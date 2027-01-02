//! Chat / translation orchestration: prompt assembly, streaming tokens, plain
//! speech polishing, atomic DB persistence, and streaming sentence TTS.

use crate::ai::client::{polish_translation, AiError, Cancellation, ChatMessage, OpenAiClient};
use crate::ai::prompts::{build_system_prompt, TRANSLATION_POLICY, TRANSLATOR_SYSTEM_PROMPT};
use crate::audio::speech::{SpeechService, SpeechSource, SpeechStreamHandle};
use crate::data::db::Db;
use crate::data::settings::SettingsStore;
use serde_json::json;
use std::collections::HashMap;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};

pub struct ChatService {
    app: AppHandle,
    settings: Arc<SettingsStore>,
    db: Arc<Db>,
    client: Arc<OpenAiClient>,
    speech: Arc<SpeechService>,
    cancels: std::sync::Mutex<HashMap<String, Arc<Cancellation>>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ChatMode {
    Chat,
    Translate,
}

impl ChatMode {
    pub fn parse(value: &str) -> Self {
        if value.eq_ignore_ascii_case("translate") {
            ChatMode::Translate
        } else {
            ChatMode::Chat
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            ChatMode::Chat => "chat",
            ChatMode::Translate => "translate",
        }
    }
}

impl ChatService {
    pub fn new(
        app: AppHandle,
        settings: Arc<SettingsStore>,
        db: Arc<Db>,
        speech: Arc<SpeechService>,
    ) -> Self {
        let client = Arc::new(OpenAiClient::new(settings.clone()));
        Self {
            app,
            settings,
            db,
            client,
            speech,
            cancels: std::sync::Mutex::new(HashMap::new()),
        }
    }

    pub fn client(&self) -> &Arc<OpenAiClient> {
        &self.client
    }

    fn emit_ai(&self, request_id: &str, kind: &str, mode: ChatMode, session_id: i64, speak: bool, surface: &str, extra: serde_json::Value) {
        let mut payload = json!({
            "requestId": request_id,
            "kind": kind,
            "mode": mode.as_str(),
            "sessionId": session_id,
            "speak": speak,
            "surface": surface,
        });
        if let (Some(dst), Some(src)) = (payload.as_object_mut(), extra.as_object()) {
            for (k, v) in src {
                dst.insert(k.clone(), v.clone());
            }
        }
        let _ = self.app.emit("ai-stream", payload);
    }

    fn resolve_session(&self, requested: Option<i64>) -> i64 {
        let Some(id) = requested else { return 1 };
        if id == 1 {
            return 1;
        }
        match self.db.list_sessions() {
            Ok(list) if list.iter().any(|s| s.id == id) => id,
            _ => 1,
        }
    }

    /// Start a chat/translation request. Returns immediately; progress is
    /// reported via `ai-stream` events and speech via `speech-*` events.
    pub fn start(
        self: &Arc<Self>,
        request_id: String,
        input: String,
        mode: ChatMode,
        session_id: Option<i64>,
        speak: bool,
        surface: String,
    ) {
        let input = input.trim().to_string();
        if input.is_empty() {
            return;
        }
        // Cancel any previous run with the same id.
        if let Some(prev) = self.cancels.lock().unwrap_or_else(|p| p.into_inner()).remove(&request_id) {
            prev.cancel();
        }
        let cancel = Cancellation::new();
        self.cancels
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .insert(request_id.clone(), cancel.clone());
        let service = self.clone();
        tauri::async_runtime::spawn(async move {
            service
                .run_request(request_id, input, mode, session_id, speak, surface, cancel)
                .await;
        });
    }

    pub fn stop(&self, request_id: &str) {
        let cancel = self
            .cancels
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .get(request_id)
            .cloned();
        if let Some(c) = cancel {
            c.cancel();
        }
        // Also stop any in-flight TTS (including post-stream translation audio).
        self.speech.stop_all();
    }

    pub async fn warm_up(&self) -> Result<(), AiError> {
        self.client.warm_up().await
    }

    async fn run_request(
        self: Arc<Self>,
        request_id: String,
        input: String,
        mode: ChatMode,
        session_id: Option<i64>,
        speak: bool,
        surface: String,
        cancel: Arc<Cancellation>,
    ) {
        let session = self.resolve_session(session_id);
        let settings = self.settings.load();
        let messages: Vec<ChatMessage> = match mode {
            ChatMode::Translate => vec![
                ChatMessage::new("system", TRANSLATOR_SYSTEM_PROMPT),
                ChatMessage::new("user", input.clone()),
            ],
            ChatMode::Chat => {
                let mut history = self
                    .db
                    .get_recent_context(session, settings.context_messages)
                    .unwrap_or_default();
                while history.first().map(|m| m.role != "User").unwrap_or(false) {
                    history.remove(0);
                }
                let memories = self
                    .db
                    .retrieve_relevant_memories(&input, 6)
                    .unwrap_or_default();
                let stage = self
                    .db
                    .get_relationship()
                    .map(|r| r.stage)
                    .unwrap_or_else(|_| "A".to_string());
                let mut list = vec![ChatMessage::new(
                    "system",
                    format!("{}{}", build_system_prompt(&stage, &memories), TRANSLATION_POLICY),
                )];
                for m in history {
                    let role = if m.role.eq_ignore_ascii_case("assistant") { "assistant" } else { "user" };
                    list.push(ChatMessage::new(role, m.content));
                }
                list.push(ChatMessage::new("user", input.clone()));
                list
            }
        };

        self.emit_ai(
            &request_id,
            "start",
            mode,
            session,
            speak,
            &surface,
            json!({ "input": input }),
        );

        // Chat mode speaks sentence-by-sentence while tokens stream. Translation
        // mode waits for the plain-speech polish pass so TTS reads the final text.
        let mut speech_handle: Option<SpeechStreamHandle> = if speak && mode == ChatMode::Chat {
            Some(self.speech.start_stream(&request_id, SpeechSource::Tts, &surface))
        } else {
            None
        };

        let mut partial: String;
        let mut stream_error: Option<AiError> = None;
        {
            let partial_mutex = std::sync::Mutex::new(String::new());
            let speech_mutex = std::sync::Mutex::new(speech_handle.take());
            let app = self.app.clone();
            let rid = request_id.clone();
            let client = self.client.clone();
            let mode_str = mode.as_str().to_string();
            let surface_str = surface.clone();
            let mut on_token = |token: &str| {
                partial_mutex
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .push_str(token);
                let _ = app.emit(
                    "ai-stream",
                    json!({
                        "requestId": rid,
                        "kind": "token",
                        "token": token,
                        "mode": mode_str,
                        "sessionId": session,
                        "speak": speak,
                        "surface": surface_str,
                    }),
                );
                if let Some(handle) = speech_mutex
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .as_mut()
                {
                    handle.push_token(token);
                }
            };
            let result = client.stream_chat(&messages, &cancel, &mut on_token).await;
            partial = partial_mutex.into_inner().unwrap_or_else(|p| p.into_inner());
            speech_handle = speech_mutex.into_inner().unwrap_or_else(|p| p.into_inner());
            match result {
                Ok(reply) => {
                    // Polish translations after streaming; preserve partial on cancel.
                    if mode == ChatMode::Translate {
                        let plain = if cancel.is_cancelled() {
                            reply.clone()
                        } else {
                            polish_translation(&client, &input, &reply, &cancel).await
                        };
                        if cancel.is_cancelled() {
                            partial = reply;
                            stream_error = Some(AiError::Stopped);
                        } else {
                            partial = plain;
                        }
                    } else {
                        partial = reply;
                    }
                }
                Err(err) => {
                    stream_error = Some(err);
                }
            }
        }

        match stream_error {
            None => {
                let final_text = partial.clone();
                self.persist_turn(session, &input, &final_text, "Completed", "");
                self.emit_ai(
                    &request_id,
                    "done",
                    mode,
                    session,
                    speak,
                    &surface,
                    json!({ "text": final_text }),
                );
                if let Some(mut handle) = speech_handle.take() {
                    handle.finish();
                }
                if mode == ChatMode::Translate && speak && !final_text.trim().is_empty() && !cancel.is_cancelled() {
                    let mut handle = self.speech.start_stream(&request_id, SpeechSource::Translate, &surface);
                    handle.push_text(&final_text);
                    handle.finish();
                }
            }
            Some(AiError::Stopped) => {
                let final_text = partial.clone();
                self.persist_turn(session, &input, &final_text, "Stopped", "");
                self.emit_ai(
                    &request_id,
                    "stopped",
                    mode,
                    session,
                    speak,
                    &surface,
                    json!({ "text": final_text }),
                );
                if let Some(mut handle) = speech_handle.take() {
                    handle.cancel();
                }
            }
            Some(err) => {
                let final_text = partial.clone();
                let error_text = err.to_string();
                self.persist_turn(session, &input, &final_text, "Failed", &error_text);
                self.emit_ai(
                    &request_id,
                    "error",
                    mode,
                    session,
                    speak,
                    &surface,
                    json!({ "text": final_text, "error": error_text }),
                );
                if let Some(mut handle) = speech_handle.take() {
                    handle.cancel();
                }
            }
        }
        self.cancels
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(&request_id);
    }

    fn persist_turn(&self, session: i64, input: &str, content: &str, status: &str, error: &str) {
        if let Err(_err) = self.db.add_turn(session, input, content, status, error) {
            // Never log conversation content; just notify the UI.
            let _ = self.app.emit(
                "toast",
                json!({ "kind": "warning", "message": "对话记录未能写入本地数据库，请检查磁盘权限。" }),
            );
        }
    }
}
