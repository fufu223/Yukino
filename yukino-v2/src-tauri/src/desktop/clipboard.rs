//! Clipboard helpers + best-effort selection capture for the translation hotkey.

use crate::desktop::win32;
use crate::state::{now_ms, AppState};
use serde_json::json;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tauri_plugin_clipboard_manager::ClipboardExt;

pub const MAX_CAPTURE_CHARS: usize = 4000;

pub fn read_clipboard_text(app: &AppHandle) -> String {
    app.clipboard().read_text().unwrap_or_default()
}

pub fn write_clipboard_text(app: &AppHandle, text: &str) -> Result<(), String> {
    app.clipboard()
        .write_text(text.to_string())
        .map_err(|e| format!("写入剪贴板失败：{e}"))
}

/// Capture selected text by sending Ctrl+C to the foreground app (if it is not
/// us), then fall back to the existing clipboard content when nothing new was
/// copied. Pure local operation; nothing leaves the machine except the final
/// translation request the user explicitly triggered.
pub async fn capture_selection_or_clipboard(app: &AppHandle) -> Option<String> {
    let before = read_clipboard_text(app);
    let own_pid = std::process::id();
    let should_copy = match win32::foreground_info() {
        Some(info) => info.pid != own_pid,
        None => false,
    };
    let mut after = read_clipboard_text(app);
    if should_copy {
        win32::send_ctrl_c();
        tokio::time::sleep(Duration::from_millis(180)).await;
        after = read_clipboard_text(app);
        // Some apps process WM_COPY asynchronously; give them one more short
        // window when the clipboard has not changed yet.
        if after == before {
            tokio::time::sleep(Duration::from_millis(140)).await;
            after = read_clipboard_text(app);
        }
    }
    let chosen = if !after.trim().is_empty() && after != before {
        after
    } else if !before.trim().is_empty() {
        before
    } else {
        after
    };
    let trimmed = chosen.trim();
    if trimmed.is_empty() {
        return None;
    }
    let text: String = trimmed.chars().take(MAX_CAPTURE_CHARS).collect();
    Some(text)
}

/// Hotkey entry: capture selection/clipboard and start a zero-context
/// translation streamed into the pet bubble (and spoken in plain Japanese).
pub fn translate_selection_and_speak(app: &AppHandle, state: &Arc<AppState>) {
    let app = app.clone();
    let state = state.clone();
    tauri::async_runtime::spawn(async move {
        let Some(text) = capture_selection_or_clipboard(&app).await else {
            let _ = app.emit(
                "toast",
                json!({ "kind": "warning", "message": "没有可翻译的选中文本或剪贴板内容。" }),
            );
            return;
        };
        state.runtime.touch_activity();
        let request_id = format!("translate-{}", now_ms());
        state.chat.start(
            request_id,
            text,
            crate::ai::chat::ChatMode::Translate,
            Some(1),
            true,
            "bubble".to_string(),
        );
    });
}
