//! Incremental OpenAI-compatible SSE decoder + non-streaming JSON parser.
//! Mirrors the legacy OpenAIChatClient semantics, including preserving partial
//! text before reporting truncation / output-limit errors.
use serde_json::Value;
use thiserror::Error;

#[derive(Debug, Error, PartialEq, Eq, Clone)]
pub enum SseError {
    #[error("连接在回复完成前中断，请重试。已收到的文字已保留。")]
    Truncated,
    #[error("回复达到输出上限，尚未完成。可以提高最大输出后重试。")]
    OutputLimit,
    #[error("服务未正常完成文字回复，请重试或检查模型配置。")]
    UnexpectedFinish(String),
    #[error("服务在生成过程中返回错误，请稍后重试。")]
    ApiError,
    #[error("服务返回的回复格式无效，请检查 API 地址或重试。")]
    InvalidJson,
}

#[derive(Debug, PartialEq, Eq, Clone)]
pub enum SseItem {
    Token(String),
    Done,
}

#[derive(Debug, Default)]
pub struct SseDecoder {
    event_data: String,
    done: bool,
    finished: bool,
    output: String,
}

impl SseDecoder {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn output(&self) -> &str {
        &self.output
    }

    pub fn is_done(&self) -> bool {
        self.done
    }

    /// Feed one line without its trailing newline (a trailing `\r` is tolerated).
    pub fn push_line(&mut self, raw_line: &str) -> Result<Vec<SseItem>, SseError> {
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
        if line.is_empty() {
            return self.process_event();
        }
        if let Some(rest) = line.strip_prefix("data:") {
            if !self.event_data.is_empty() {
                self.event_data.push('\n');
            }
            self.event_data.push_str(rest.trim_start_matches(' '));
        }
        // Comments (`:`), `event:`, `id:`, `retry:` are ignored.
        Ok(Vec::new())
    }

    /// Call at EOF. Processes any unterminated final event and validates that
    /// the stream ended with `[DONE]` or a `finish_reason`.
    pub fn finish(&mut self) -> Result<Vec<SseItem>, SseError> {
        let mut items = self.process_event()?;
        if !self.done && !self.finished {
            return Err(SseError::Truncated);
        }
        if self.done {
            items.push(SseItem::Done);
        }
        Ok(items)
    }

    fn process_event(&mut self) -> Result<Vec<SseItem>, SseError> {
        if self.event_data.is_empty() {
            return Ok(Vec::new());
        }
        let data = std::mem::take(&mut self.event_data);
        let data = data.trim();
        if data.is_empty() {
            return Ok(Vec::new());
        }
        if data == "[DONE]" {
            self.done = true;
            return Ok(Vec::new());
        }
        let root: Value = serde_json::from_str(data).map_err(|_| SseError::InvalidJson)?;
        if let Some(error) = root.get("error") {
            if !error.is_null() {
                return Err(SseError::ApiError);
            }
        }
        let Some(choices) = root.get("choices").and_then(|v| v.as_array()) else {
            return Ok(Vec::new());
        };
        let Some(choice) = choices.first() else {
            return Ok(Vec::new()); // usage-only metadata event
        };
        let mut items = Vec::new();
        if let Some(token) = choice
            .get("delta")
            .and_then(|d| d.get("content"))
            .and_then(|c| c.as_str())
        {
            if !token.is_empty() {
                self.output.push_str(token);
                items.push(SseItem::Token(token.to_string()));
            }
        }
        // Preserve text before reporting a bad finish reason.
        match choice.get("finish_reason").and_then(|r| r.as_str()) {
            Some("length") => return Err(SseError::OutputLimit),
            Some("stop") => self.finished = true,
            Some(other) => return Err(SseError::UnexpectedFinish(other.to_string())),
            None => {}
        }
        Ok(items)
    }
}

/// Parse a non-streaming (or JSON-fallback) chat completion body.
pub fn parse_non_streaming(body: &str) -> Result<String, SseError> {
    let root: Value = serde_json::from_str(body).map_err(|_| SseError::InvalidJson)?;
    if let Some(error) = root.get("error") {
        if !error.is_null() {
            return Err(SseError::ApiError);
        }
    }
    let choices = root
        .get("choices")
        .and_then(|c| c.as_array())
        .ok_or(SseError::InvalidJson)?;
    let choice = choices.first().ok_or(SseError::InvalidJson)?;
    let reply = choice
        .get("message")
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_str())
        .unwrap_or("");
    if reply.trim().is_empty() {
        return Err(SseError::InvalidJson);
    }
    match choice.get("finish_reason").and_then(|r| r.as_str()) {
        Some("length") => Err(SseError::OutputLimit),
        Some("stop") | None => Ok(reply.to_string()),
        Some(other) => Err(SseError::UnexpectedFinish(other.to_string())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(body: &str) -> (Result<String, SseError>, Vec<String>) {
        let mut decoder = SseDecoder::new();
        let mut tokens = Vec::new();
        let mut result: Result<(), SseError> = Ok(());
        for line in body.split('\n') {
            match decoder.push_line(line) {
                Ok(items) => {
                    for item in items {
                        if let SseItem::Token(t) = item {
                            tokens.push(t);
                        }
                    }
                }
                Err(e) => {
                    result = Err(e);
                    break;
                }
            }
        }
        if result.is_ok() {
            match decoder.finish() {
                Ok(_) => {}
                Err(e) => result = Err(e),
            }
        }
        let out = decoder.output().to_string();
        (result.map(|_| out), tokens)
    }

    const HELLO: &str = "data: {\"choices\":[{\"delta\":{\"content\":\"hello\"},\"finish_reason\":null}]}\n\ndata: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n";

    #[test]
    fn streaming_tokens_and_done() {
        let (res, tokens) = run(HELLO);
        assert_eq!(res.unwrap(), "hello");
        assert_eq!(tokens, vec!["hello"]);
    }

    #[test]
    fn multiline_events_and_metadata_are_handled() {
        let body = ": heartbeat\n\nevent: message\ndata: {\"choices\":\ndata: [{\"delta\":{\"content\":\"hello\"}}]}\n\ndata: {\"choices\":[],\"usage\":{}}\n\ndata: [DONE]\n\n";
        let (res, tokens) = run(body);
        assert_eq!(res.unwrap(), "hello");
        assert_eq!(tokens, vec!["hello"]);
    }

    #[test]
    fn finish_without_done_is_accepted() {
        let body = HELLO.replace("data: [DONE]\n\n", "");
        let (res, _) = run(&body);
        assert_eq!(res.unwrap(), "hello");
    }

    #[test]
    fn truncated_stream_is_rejected_but_partial_kept() {
        let body = "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\n";
        let mut decoder = SseDecoder::new();
        for line in body.split('\n') {
            let _ = decoder.push_line(line);
        }
        let err = decoder.finish().unwrap_err();
        assert_eq!(err, SseError::Truncated);
        assert_eq!(decoder.output(), "partial");
    }

    #[test]
    fn error_event_is_rejected() {
        let (res, _) = run("data: {\"error\":{\"message\":\"test error\"}}\n\n");
        assert_eq!(res.unwrap_err(), SseError::ApiError);
    }

    #[test]
    fn malformed_and_empty_responses_are_rejected() {
        let (res, _) = run("data: {broken}\n\n");
        assert_eq!(res.unwrap_err(), SseError::InvalidJson);
        let (res, _) = run("data: [DONE]\n\n");
        assert_eq!(res.unwrap(), "", "empty reply is rejected by the client layer");
    }

    #[test]
    fn output_limit_preserves_partial_text() {
        let body = "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\ndata: {\"choices\":[{\"delta\":{},\"finish_reason\":\"length\"}]}\n\n";
        let mut decoder = SseDecoder::new();
        let mut err = None;
        for line in body.split('\n') {
            if let Err(e) = decoder.push_line(line) {
                err = Some(e);
                break;
            }
        }
        assert_eq!(err, Some(SseError::OutputLimit));
        assert_eq!(decoder.output(), "partial");
    }

    #[test]
    fn unexpected_finish_reason_is_rejected() {
        let body = "data: {\"choices\":[{\"delta\":{\"content\":\"hi\"},\"finish_reason\":\"content_filter\"}]}\n\ndata: [DONE]\n\n";
        let (res, _) = run(body);
        assert!(matches!(res, Err(SseError::UnexpectedFinish(_))));
    }

    #[test]
    fn non_streaming_json_parsing() {
        let body = r#"{"choices":[{"message":{"content":"hello"},"finish_reason":"stop"}]}"#;
        assert_eq!(parse_non_streaming(body).unwrap(), "hello");
        let limited = r#"{"choices":[{"message":{"content":"partial"},"finish_reason":"length"}]}"#;
        assert_eq!(parse_non_streaming(limited).unwrap_err(), SseError::OutputLimit);
        let empty = r#"{"choices":[{"message":{"content":"  "},"finish_reason":"stop"}]}"#;
        assert!(parse_non_streaming(empty).is_err());
        let err = r#"{"error":{"message":"secret body"}}"#;
        assert_eq!(parse_non_streaming(err).unwrap_err(), SseError::ApiError);
    }

    #[test]
    fn crlf_lines_are_supported() {
        let body = HELLO.replace('\n', "\r\n");
        let (res, _) = run(&body);
        assert_eq!(res.unwrap(), "hello");
    }
}
