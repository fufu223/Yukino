//! OpenAI-compatible Chat Completions client with SSE streaming, JSON
//! fallback, cancellation, sanitized errors and a 2-minute total timeout.
//! Mirrors the legacy OpenAIChatClient contract.

use crate::ai::plain::{has_leftovers, to_plain};
use crate::ai::sse::{parse_non_streaming, SseDecoder, SseError, SseItem};
use crate::data::settings::{is_api_key_text_valid, SettingsStore};
use futures_util::StreamExt;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use thiserror::Error;
use tokio::sync::Notify;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Clone, Debug, Serialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

impl ChatMessage {
    pub fn new(role: &str, content: impl Into<String>) -> Self {
        Self { role: role.to_string(), content: content.into() }
    }
}

#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum AiError {
    #[error("API Key 未配置，请先在设置中填写。")]
    MissingKey,
    #[error("API Key 含有中文、全角字符或不可打印字符，请切换英文输入法后重新粘贴。")]
    InvalidKey,
    #[error("请求已停止。")]
    Stopped,
    #[error("请求超时，请稍后重试。已收到的文字已保留。")]
    Timeout,
    #[error("请求失败（HTTP {status}）。请检查 API 配置或稍后重试。{hint}")]
    Http { status: u16, hint: String },
    #[error("连接在回复完成前中断，请重试。已收到的文字已保留。")]
    Truncated,
    #[error("回复达到输出上限，尚未完成。可以提高最大输出后重试。")]
    OutputLimit,
    #[error("服务未正常完成文字回复，请重试或检查模型配置。")]
    UnexpectedFinish,
    #[error("服务在生成过程中返回错误，请稍后重试。")]
    ApiError,
    #[error("服务返回的回复格式无效，请检查 API 地址或重试。")]
    InvalidResponse,
    #[error("服务返回了空回复，请重试。")]
    EmptyReply,
    #[error("无法连接服务，请检查网络、代理与 API 地址。")]
    Network,
}

/// Cooperative cancellation token used by `ai_stop` and session teardown.
pub struct Cancellation {
    cancelled: AtomicBool,
    notify: Notify,
}

impl Cancellation {
    pub fn new() -> Arc<Self> {
        Arc::new(Self { cancelled: AtomicBool::new(false), notify: Notify::new() })
    }

    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        self.notify.notify_waiters();
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    pub async fn cancelled(&self) {
        if self.is_cancelled() {
            return;
        }
        let notified = self.notify.notified();
        if self.is_cancelled() {
            return;
        }
        notified.await;
    }
}

pub struct OpenAiClient {
    http: reqwest::Client,
    settings: Arc<SettingsStore>,
}

impl OpenAiClient {
    pub fn new(settings: Arc<SettingsStore>) -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self { http, settings }
    }

    fn sanitize(&self, message: &str) -> String {
        let key = self.settings.load().api_key;
        if key.len() >= 6 && message.contains(&key) {
            message.replace(&key, "[redacted]")
        } else {
            message.to_string()
        }
    }

    fn status_hint(status: u16) -> &'static str {
        match status {
            401 => "（HTTP 401：API Key 无效、已过期或与当前接口地址不匹配）",
            403 => "（HTTP 403：无权访问该模型或接口）",
            404 => "（HTTP 404：API 地址或模型名称不正确）",
            429 => "（HTTP 429：请求过于频繁或免费额度已用完，请稍后重试）",
            _ => "",
        }
    }

    /// Stream (or fetch) a chat completion. `on_token` receives incremental
    /// tokens; the complete text is returned. Partial text before errors is
    /// delivered through `on_token` and mirrored in the returned error context
    /// by the caller.
    pub async fn stream_chat<F>(
        &self,
        messages: &[ChatMessage],
        cancel: &Arc<Cancellation>,
        mut on_token: F,
    ) -> Result<String, AiError>
    where
        F: FnMut(&str),
    {
        let settings = self.settings.load();
        if settings.api_key.trim().is_empty() {
            return Err(AiError::MissingKey);
        }
        if !is_api_key_text_valid(&settings.api_key) {
            return Err(AiError::InvalidKey);
        }
        let url = format!("{}/chat/completions", settings.base_url.trim_end_matches('/'));
        let body = serde_json::json!({
            "model": settings.model,
            "messages": messages.iter().map(|m| serde_json::json!({"role": m.role, "content": m.content})).collect::<Vec<_>>(),
            "temperature": settings.temperature,
            "max_tokens": settings.max_tokens,
            "stream": settings.enable_streaming,
        });
        let request = self
            .http
            .post(&url)
            .bearer_auth(&settings.api_key)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .json(&body);

        let fut = async {
            let response = tokio::select! {
                _ = cancel.cancelled() => return Err(AiError::Stopped),
                res = request.send() => res.map_err(|e| self.map_reqwest_error(e))?,
            };
            let status = response.status();
            if !status.is_success() {
                return Err(AiError::Http {
                    status: status.as_u16(),
                    hint: Self::status_hint(status.as_u16()).to_string(),
                });
            }
            let content_type = response
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_ascii_lowercase();
            if !settings.enable_streaming || content_type.starts_with("application/json") {
                let bytes = tokio::select! {
                    _ = cancel.cancelled() => return Err(AiError::Stopped),
                    res = response.bytes() => res.map_err(|e| self.map_reqwest_error(e))?,
                };
                let text = String::from_utf8_lossy(&bytes);
                let reply = parse_non_streaming(&text).map_err(Self::map_sse_error)?;
                on_token(&reply);
                if cancel.is_cancelled() {
                    return Err(AiError::Stopped);
                }
                return Ok(reply);
            }

            let mut stream = response.bytes_stream();
            let mut decoder = SseDecoder::new();
            let mut pending: Vec<u8> = Vec::new();
            let mut stream_error: Option<SseError> = None;
            loop {
                let chunk = tokio::select! {
                    _ = cancel.cancelled() => return Err(AiError::Stopped),
                    next = stream.next() => next,
                };
                let Some(chunk) = chunk else { break };
                let chunk = chunk.map_err(|e| self.map_reqwest_error(e))?;
                pending.extend_from_slice(&chunk);
                while let Some(pos) = pending.iter().position(|b| *b == b'\n') {
                    let line_bytes: Vec<u8> = pending.drain(..=pos).collect();
                    let line = String::from_utf8_lossy(&line_bytes);
                    let line = line.trim_end_matches('\n').trim_end_matches('\r');
                    match decoder.push_line(line) {
                        Ok(items) => {
                            for item in items {
                                if let SseItem::Token(token) = item {
                                    on_token(&token);
                                }
                            }
                        }
                        Err(err) => {
                            stream_error = Some(err);
                            break;
                        }
                    }
                }
                if stream_error.is_some() {
                    break;
                }
            }
            if stream_error.is_none() && !pending.is_empty() {
                let line = String::from_utf8_lossy(&pending);
                let line = line.trim_end_matches('\n').trim_end_matches('\r');
                if let Err(err) = decoder.push_line(line) {
                    stream_error = Some(err);
                } else if let Ok(items) = decoder.push_line("") {
                    for item in items {
                        if let SseItem::Token(token) = item {
                            on_token(&token);
                        }
                    }
                }
            }
            if let Some(err) = stream_error {
                return Err(Self::map_sse_error(err));
            }
            match decoder.finish() {
                Ok(items) => {
                    for item in items {
                        if let SseItem::Token(token) = item {
                            on_token(&token);
                        }
                    }
                }
                Err(err) => return Err(Self::map_sse_error(err)),
            }
            if decoder.output().trim().is_empty() {
                return Err(AiError::EmptyReply);
            }
            Ok(decoder.output().to_string())
        };

        match tokio::time::timeout(REQUEST_TIMEOUT, fut).await {
            Ok(result) => result,
            Err(_) => {
                if cancel.is_cancelled() {
                    Err(AiError::Stopped)
                } else {
                    Err(AiError::Timeout)
                }
            }
        }
    }

    fn map_sse_error(err: SseError) -> AiError {
        match err {
            SseError::Truncated => AiError::Truncated,
            SseError::OutputLimit => AiError::OutputLimit,
            SseError::UnexpectedFinish(_) => AiError::UnexpectedFinish,
            SseError::ApiError => AiError::ApiError,
            SseError::InvalidJson => AiError::InvalidResponse,
        }
    }

    fn map_reqwest_error(&self, err: reqwest::Error) -> AiError {
        if err.is_timeout() {
            AiError::Timeout
        } else {
            // Keep error strings short and sanitized; never include request body.
            let _ = self.sanitize(&err.to_string());
            AiError::Network
        }
    }

    /// Background warm-up request to wake up cold upstream models. Errors are
    /// sanitized and returned for the settings "test connection" action.
    pub async fn warm_up(&self) -> Result<(), AiError> {
        let settings = self.settings.load();
        if settings.api_key.trim().is_empty() {
            return Err(AiError::MissingKey);
        }
        if !is_api_key_text_valid(&settings.api_key) {
            return Err(AiError::InvalidKey);
        }
        let url = format!("{}/chat/completions", settings.base_url.trim_end_matches('/'));
        let body = serde_json::json!({
            "model": settings.model,
            "messages": [{"role": "user", "content": "hi"}],
            "max_tokens": 1,
            "stream": false,
        });
        let fut = async {
            let response = self
                .http
                .post(&url)
                .bearer_auth(&settings.api_key)
                .json(&body)
                .timeout(Duration::from_secs(45))
                .send()
                .await
                .map_err(|e| self.map_reqwest_error(e))?;
            let status = response.status();
            if !status.is_success() {
                return Err(AiError::Http {
                    status: status.as_u16(),
                    hint: Self::status_hint(status.as_u16()).to_string(),
                });
            }
            let _ = response.bytes().await;
            Ok(())
        };
        match tokio::time::timeout(Duration::from_secs(50), fut).await {
            Ok(r) => r,
            Err(_) => Err(AiError::Timeout),
        }
    }
}

/// Polish a translation reply: convert polite forms to plain speech, retry once
/// with a strict prompt if Latin/Chinese leftovers remain. Never loses the
/// original translation if the retry fails.
pub async fn polish_translation(
    client: &OpenAiClient,
    input: &str,
    raw: &str,
    cancel: &Arc<Cancellation>,
) -> String {
    let plain = to_plain(raw);
    if !has_leftovers(&plain) {
        return plain;
    }
    let strict = vec![
        ChatMessage::new("system", crate::ai::prompts::STRICT_TRANSLATOR_PROMPT),
        ChatMessage::new("user", input),
    ];
    let mut retried_text = String::new();
    let result = client
        .stream_chat(&strict, cancel, |t| retried_text.push_str(t))
        .await;
    match result {
        Ok(reply) => {
            let retried = to_plain(&reply);
            if !has_leftovers(&retried) {
                retried
            } else {
                plain
            }
        }
        Err(_) => plain,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::settings::AppSettings;
    use std::sync::atomic::AtomicU64;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    static PORT_SEQ: AtomicU64 = AtomicU64::new(0);

    fn temp_store(api_key: &str, base_url: &str, streaming: bool) -> (Arc<SettingsStore>, std::path::PathBuf) {
        let n = PORT_SEQ.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("yukino-ai-test-{}-{}", std::process::id(), n));
        let _ = std::fs::create_dir_all(&dir);
        let store = Arc::new(SettingsStore::new(dir.join("settings.dat")));
        store
            .save(AppSettings {
                api_key: api_key.into(),
                base_url: base_url.into(),
                model: "test-model".into(),
                enable_streaming: streaming,
                ..AppSettings::default()
            })
            .unwrap();
        (store, dir)
    }

    async fn spawn_mock(status: u16, content_type: &'static str, body: &'static str) -> (String, tokio::task::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buf = vec![0u8; 8192];
            let mut req = Vec::new();
            loop {
                let n = socket.read(&mut buf).await.unwrap();
                if n == 0 {
                    break;
                }
                req.extend_from_slice(&buf[..n]);
                if req.windows(4).any(|w| w == b"\r\n\r\n") {
                    break;
                }
            }
            let request_text = String::from_utf8_lossy(&req).to_string();
            let response = format!(
                "HTTP/1.1 {status} X\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = socket.write_all(response.as_bytes()).await;
            let _ = socket.flush().await;
            request_text
        });
        (format!("http://{addr}/v1"), handle)
    }

    fn msgs() -> Vec<ChatMessage> {
        vec![ChatMessage::new("system", "s"), ChatMessage::new("user", "hello")]
    }

    const STREAM_HELLO: &str = "data: {\"choices\":[{\"delta\":{\"content\":\"hello\"},\"finish_reason\":null}]}\n\ndata: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n";
    const JSON_HELLO: &str = "{\"choices\":[{\"message\":{\"content\":\"hello\"},\"finish_reason\":\"stop\"}]}";
    const PARTIAL: &str = "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\n";

    #[tokio::test]
    async fn streaming_tokens_and_request_shape() {
        let (base, handle) = spawn_mock(200, "text/event-stream", STREAM_HELLO).await;
        let (store, dir) = temp_store("sk-or-v1-test", &base, true);
        let client = OpenAiClient::new(store);
        let mut tokens = Vec::new();
        let cancel = Cancellation::new();
        let reply = client.stream_chat(&msgs(), &cancel, |t| tokens.push(t.to_string())).await.unwrap();
        assert_eq!(reply, "hello");
        assert_eq!(tokens, vec!["hello"]);
        let req = handle.await.unwrap();
        assert!(req.starts_with("POST /v1/chat/completions"));
        assert!(req.contains("Bearer sk-or-v1-test"));
        assert!(req.contains("\"stream\":true"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn non_streaming_json_and_json_fallback() {
        let (base, _h) = spawn_mock(200, "application/json", JSON_HELLO).await;
        let (store, dir) = temp_store("sk-or-v1-test", &base, false);
        let client = OpenAiClient::new(store);
        let cancel = Cancellation::new();
        assert_eq!(client.stream_chat(&msgs(), &cancel, |_| {}).await.unwrap(), "hello");
        let _ = std::fs::remove_dir_all(dir);

        // Streaming requested, but server answers JSON -> fallback.
        let (base, _h) = spawn_mock(200, "application/json", JSON_HELLO).await;
        let (store, dir) = temp_store("sk-or-v1-test", &base, true);
        let client = OpenAiClient::new(store);
        assert_eq!(client.stream_chat(&msgs(), &cancel, |_| {}).await.unwrap(), "hello");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn finish_without_done_and_multiline_events() {
        let body = ": heartbeat\n\nevent: message\ndata: {\"choices\":\ndata: [{\"delta\":{\"content\":\"hello\"}}]}\n\ndata: {\"choices\":[],\"usage\":{}}\n\ndata: [DONE]\n\n";
        let (base, _h) = spawn_mock(200, "text/event-stream", body).await;
        let (store, dir) = temp_store("sk-or-v1-test", &base, true);
        let client = OpenAiClient::new(store);
        let cancel = Cancellation::new();
        assert_eq!(client.stream_chat(&msgs(), &cancel, |_| {}).await.unwrap(), "hello");
        let _ = std::fs::remove_dir_all(dir);

        // Valid finish_reason without [DONE] is accepted.
        let no_done = "data: {\"choices\":[{\"delta\":{\"content\":\"hello\"},\"finish_reason\":\"stop\"}]}\n\n";
        let (base, _h) = spawn_mock(200, "text/event-stream", no_done).await;
        let (store, dir) = temp_store("sk-or-v1-test", &base, true);
        let client = OpenAiClient::new(store);
        assert_eq!(client.stream_chat(&msgs(), &cancel, |_| {}).await.unwrap(), "hello");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn truncated_and_empty_and_output_limit_errors() {
        let (base, _h) = spawn_mock(200, "text/event-stream", PARTIAL).await;
        let (store, dir) = temp_store("sk-or-v1-test", &base, true);
        let client = OpenAiClient::new(store);
        let cancel = Cancellation::new();
        let mut partial = String::new();
        let err = client.stream_chat(&msgs(), &cancel, |t| partial.push_str(t)).await.unwrap_err();
        assert_eq!(err, AiError::Truncated);
        assert_eq!(partial, "partial");
        let _ = std::fs::remove_dir_all(dir);

        let (base, _h) = spawn_mock(200, "text/event-stream", "data: [DONE]\n\n").await;
        let (store, dir) = temp_store("sk-or-v1-test", &base, true);
        let client = OpenAiClient::new(store);
        assert_eq!(client.stream_chat(&msgs(), &cancel, |_| {}).await.unwrap_err(), AiError::EmptyReply);
        let _ = std::fs::remove_dir_all(dir);

        let limit = "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\ndata: {\"choices\":[{\"delta\":{},\"finish_reason\":\"length\"}]}\n\n";
        let (base, _h) = spawn_mock(200, "text/event-stream", limit).await;
        let (store, dir) = temp_store("sk-or-v1-test", &base, true);
        let client = OpenAiClient::new(store);
        let mut partial = String::new();
        let err = client.stream_chat(&msgs(), &cancel, |t| partial.push_str(t)).await.unwrap_err();
        assert_eq!(err, AiError::OutputLimit);
        assert_eq!(partial, "partial");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn http_errors_do_not_leak_body_or_key() {
        let (base, _h) = spawn_mock(401, "text/plain", "synthetic-test-key secret response").await;
        let (store, dir) = temp_store("sk-or-v1-test", &base, true);
        let client = OpenAiClient::new(store);
        let cancel = Cancellation::new();
        let err = client.stream_chat(&msgs(), &cancel, |_| {}).await.unwrap_err();
        match err {
            AiError::Http { status, hint } => {
                assert_eq!(status, 401);
                let text = format!("{hint}");
                assert!(!text.contains("secret"));
                assert!(!text.contains("sk-or-v1"));
            }
            other => panic!("unexpected error {other:?}"),
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn non_ascii_and_missing_keys_are_rejected_before_sending() {
        // Write an invalid legacy key directly (SettingsStore::save refuses it,
        // which is the same validation the client must enforce at request time).
        let dir = std::env::temp_dir().join(format!("yukino-ai-badkey-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("settings.dat");
        crate::data::settings::write_settings_file(
            &path,
            &AppSettings {
                api_key: "保存设置".into(),
                base_url: "http://127.0.0.1:1/v1".into(),
                ..AppSettings::default()
            },
        )
        .unwrap();
        let store = Arc::new(SettingsStore::new(path));
        let client = OpenAiClient::new(store);
        let cancel = Cancellation::new();
        assert_eq!(client.stream_chat(&msgs(), &cancel, |_| {}).await.unwrap_err(), AiError::InvalidKey);
        let _ = std::fs::remove_dir_all(dir);
        let (store, dir) = temp_store("", "http://127.0.0.1:1/v1", true);
        let client = OpenAiClient::new(store);
        assert_eq!(client.stream_chat(&msgs(), &cancel, |_| {}).await.unwrap_err(), AiError::MissingKey);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn cancellation_stops_streaming() {
        // Server sends headers and one token, then stalls; cancel should return promptly.
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 4096];
            let _ = socket.read(&mut buf).await;
            let head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n";
            let _ = socket.write_all(head.as_bytes()).await;
            let _ = socket
                .write_all(b"data: {\"choices\":[{\"delta\":{\"content\":\"first\"}}]}\n\n")
                .await;
            let _ = socket.flush().await;
            tokio::time::sleep(Duration::from_secs(5)).await;
        });
        let (store, dir) = temp_store("sk-or-v1-test", &format!("http://{addr}/v1"), true);
        let client = Arc::new(OpenAiClient::new(store));
        let cancel = Cancellation::new();
        let cancel2 = cancel.clone();
        let mut got = String::new();
        let c2 = client.clone();
        let task = tokio::spawn(async move {
            let r = c2.stream_chat(&msgs(), &cancel2, |t| got.push_str(t)).await;
            (r, got)
        });
        tokio::time::sleep(Duration::from_millis(250)).await;
        cancel.cancel();
        let (res, got) = tokio::time::timeout(Duration::from_secs(2), task).await.unwrap().unwrap();
        assert_eq!(res.unwrap_err(), AiError::Stopped);
        assert_eq!(got, "first");
        server.abort();
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn plain_polish_is_deterministic_and_retry_gate_works() {
        assert_eq!(to_plain("今日はお疲れさまでした、早めに休息してください。"), "今日は疲れてたのね、早めに休息しなさい。");
        assert!(has_leftovers("This is English"));
        assert!(!has_leftovers("今日は疲れてたのね。"));
    }
}
