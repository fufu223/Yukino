//! Tauri IPC commands. Keep every command thin: logic lives in modules.

use crate::ai::chat::ChatMode;
use crate::audio::catalog;
use crate::audio::speech::VoiceLinePayload;
use crate::data::db::{
    ChatSession, HistoryPage, Memory, RelationshipDeltas, RelationshipEvent, RelationshipState,
};
use crate::data::settings::AppSettings;
use crate::desktop::drag;
use crate::desktop::hotkey::{hide_quick_ask_impl, show_quick_ask_impl};
use crate::desktop::tray::{self, FORMS};
use crate::desktop::win32;
use crate::domain::autoswitch::resolve_for_local;
use crate::domain::geometry::{
    clamp_inside, compute_overlay_layout, docked_position, peek_position, pet_logical_size,
};
use crate::state::{
    apply_force_click_through, apply_overlay_interactive, apply_pet_interactive, apply_windows,
    apply_yield_state, emit_focus, emit_layout, focus_payload, now_ms, AppState, FocusStatePayload,
};
use serde_json::{json, Value};
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_autostart::ManagerExt as AutostartExt;
use tauri_plugin_clipboard_manager::ClipboardExt;

pub fn redacted_settings(settings: &AppSettings) -> AppSettings {
    let mut copy = settings.clone();
    copy.api_key.clear();
    copy
}

fn settings_for_window(window: &WebviewWindow, settings: &AppSettings) -> AppSettings {
    if window.label() == "panel" {
        settings.clone()
    } else {
        redacted_settings(settings)
    }
}

fn broadcast_settings(app: &AppHandle, settings: &AppSettings) {
    let _ = app.emit("settings-updated", redacted_settings(settings));
}

// ---------------------------------------------------------------------------
// bootstrap / settings
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn bootstrap(window: WebviewWindow, state: State<'_, Arc<AppState>>) -> Value {
    let st = state.inner();
    let settings = settings_for_window(&window, &st.settings.load());
    let layout = crate::state::layout_payload(st);
    let focus = focus_payload(st, false);
    json!({
        "settings": settings,
        "layout": layout,
        "tts": st.tts.status(),
        "audioAvailable": st.audio.is_available(),
        "focus": focus,
        "sessionId": 1,
        "version": env!("CARGO_PKG_VERSION"),
        "ambientCooldownMin": 45,
    })
}

#[tauri::command]
pub fn get_settings(state: State<'_, Arc<AppState>>) -> AppSettings {
    state.settings.load()
}

#[tauri::command]
pub fn patch_settings(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<AppState>>,
    patch: Value,
) -> Result<AppSettings, String> {
    let st = state.inner().clone();
    let old = st.settings.load();
    let new = st.settings.patch(&patch).map_err(|e| e.to_string())?;
    let has = |key: &str| patch.get(key).is_some();

    if old.enable_voice != new.enable_voice || old.voice_volume != new.voice_volume || has("EnableVoice") || has("VoiceVolume") {
        st.audio.set_volume(if new.enable_voice { new.voice_volume as f32 } else { 0.0 });
        if old.enable_voice && !new.enable_voice {
            st.speech.stop_all();
        }
    }
    if old.click_through != new.click_through || has("ClickThrough") {
        apply_force_click_through(&app, &st, new.click_through);
    }
    if old.auto_start != new.auto_start || has("AutoStart") {
        let manager = app.autolaunch();
        let result = if new.auto_start { manager.enable() } else { manager.disable() };
        if let Err(err) = result {
            let _ = app.emit(
                "toast",
                json!({ "kind": "warning", "message": format!("开机自启设置失败：{err}") }),
            );
        }
    }
    if old.tts_provider != new.tts_provider {
        let _ = app.emit("tts-status", st.tts.status());
        if new.tts_provider != "edge" {
            let tts = st.tts.clone();
            let app2 = app.clone();
            tauri::async_runtime::spawn(async move {
                let _ = tts.warm_sovits().await;
                let _ = app2.emit("tts-status", tts.status());
            });
        }
    }
    if old.fullscreen_policy != new.fullscreen_policy || has("FullscreenPolicy") {
        *st.runtime.fullscreen_policy.lock().unwrap_or_else(|p| p.into_inner()) = new.fullscreen_policy.clone();
        apply_yield_state(&app, &st);
    }
    if old.enable_ambient_context != new.enable_ambient_context || has("EnableAmbientContext") {
        st.ambient
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .set_enabled(new.enable_ambient_context);
    }
    if old.pet_scale != new.pet_scale || has("PetScale") {
        apply_scale_geometry(&app, &st, new.pet_scale, true);
    }
    if old.pet_form_id != new.pet_form_id || old.auto_switch_form != new.auto_switch_form || has("PetFormId") || has("AutoSwitchForm") {
        let _ = app.emit(
            "form-changed",
            json!({ "formId": new.pet_form_id, "autoSwitch": new.auto_switch_form, "playLine": false }),
        );
    }
    broadcast_settings(&app, &new);
    tray::refresh_tray_checks(&app, &st);
    let _ = now_ms();
    Ok(settings_for_window(&window, &new))
}

pub fn select_form_impl(
    app: &AppHandle,
    state: &Arc<AppState>,
    form_id: &str,
    auto_switch: Option<bool>,
    play_line: Option<bool>,
) -> Result<AppSettings, String> {
    let mut target = form_id.trim().to_string();
    if target.is_empty() {
        return Err("form id must not be empty".into());
    }
    let available: Vec<String> = FORMS.iter().map(|(id, _)| id.to_string()).collect();
    if auto_switch == Some(true) {
        target = resolve_for_local(chrono::Local::now(), &available);
    }
    let new = state
        .settings
        .set_form_selection(&target, auto_switch)
        .map_err(|e| e.to_string())?;
    let _ = app.emit(
        "form-changed",
        json!({
            "formId": new.pet_form_id,
            "autoSwitch": new.auto_switch_form,
            "playLine": play_line.unwrap_or(false),
        }),
    );
    broadcast_settings(app, &new);
    tray::refresh_tray_checks(app, state);
    Ok(new)
}

#[tauri::command]
pub fn set_form_selection(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    form_id: String,
    auto_switch: Option<bool>,
    play_line: Option<bool>,
) -> Result<AppSettings, String> {
    select_form_impl(&app, state.inner(), &form_id, auto_switch, play_line)
}

fn apply_scale_geometry(app: &AppHandle, state: &Arc<AppState>, scale: f64, persist_position: bool) {
    let scale = scale.clamp(0.75, 2.0);
    let (left, top, width, height, dpi, work, docked, peeked) = {
        let mut geom = state.geom.lock().unwrap_or_else(|p| p.into_inner());
        let center = (geom.left + geom.width / 2, geom.top + geom.height / 2);
        let monitor = win32::monitor_at_point(center.0, center.1);
        let dpi = monitor.scale();
        let (lw, lh) = pet_logical_size(scale);
        let w = (lw * dpi).round().max(1.0) as i32;
        let h = (lh * dpi).round().max(1.0) as i32;
        let anchor_x = geom.left + geom.width / 2;
        let anchor_bottom = geom.top + geom.height;
        let mut l = anchor_x - w / 2;
        let mut t = anchor_bottom - h;
        let work = monitor.work;
        if let Some(edge) = geom.docked_edge {
            let (x, y) = if geom.peeked {
                peek_position(edge, work, w, h, t)
            } else {
                docked_position(edge, work, w, h, t)
            };
            l = x;
            t = y;
        } else {
            let rect = crate::domain::geometry::Rect::new(l, t, w, h);
            let (cl, ct) = clamp_inside(&rect, work);
            l = cl;
            t = ct;
        }
        geom.left = l;
        geom.top = t;
        geom.width = w;
        geom.height = h;
        geom.dpi_scale = dpi;
        geom.work = work;
        geom.scale = scale;
        (l, t, w, h, dpi, work, geom.docked_edge, geom.peeked)
    };
    let _ = (width, height, dpi, work, docked, peeked);
    if persist_position {
        let _ = state.settings.update(|s| {
            s.pet_left = Some(left);
            s.pet_top = Some(top);
        });
    }
    apply_windows(app, state);
}

#[tauri::command]
pub fn set_pet_scale(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    scale: f64,
) -> Result<AppSettings, String> {
    let st = state.inner().clone();
    let scale = scale.clamp(0.75, 2.0);
    apply_scale_geometry(&app, &st, scale, false);
    let (left, top) = {
        let g = st.geom.lock().unwrap_or_else(|p| p.into_inner());
        (g.left, g.top)
    };
    let new = st
        .settings
        .update(|s| {
            s.pet_scale = scale;
            s.pet_left = Some(left);
            s.pet_top = Some(top);
        })
        .map_err(|e| e.to_string())?;
    apply_windows(&app, &st);
    broadcast_settings(&app, &new);
    Ok(redacted_settings(&new))
}

#[tauri::command]
pub fn set_force_click_through(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    enabled: bool,
) -> Result<AppSettings, String> {
    let st = state.inner().clone();
    let new = st
        .settings
        .update(|s| s.click_through = enabled)
        .map_err(|e| e.to_string())?;
    apply_force_click_through(&app, &st, enabled);
    tray::refresh_tray_checks(&app, &st);
    broadcast_settings(&app, &new);
    Ok(redacted_settings(&new))
}

#[tauri::command]
pub fn set_overlay_interactive(app: AppHandle, state: State<'_, Arc<AppState>>, interactive: bool) {
    apply_overlay_interactive(&app, state.inner(), interactive);
}

#[tauri::command]
pub fn set_pet_interactive(app: AppHandle, state: State<'_, Arc<AppState>>, interactive: bool) {
    apply_pet_interactive(&app, state.inner(), interactive);
}

#[tauri::command]
pub fn start_pet_drag(app: AppHandle, state: State<'_, Arc<AppState>>) {
    drag::start_pet_drag(app, state.inner().clone());
}

#[tauri::command]
pub fn notify_pet_click(state: State<'_, Arc<AppState>>) {
    state.runtime.touch_activity();
}

#[tauri::command]
pub fn report_user_activity(state: State<'_, Arc<AppState>>) {
    state.runtime.touch_activity();
}

#[tauri::command]
pub fn recall_pet(app: AppHandle, state: State<'_, Arc<AppState>>) {
    tray::recall_pet_impl(&app, state.inner());
}

// ---------------------------------------------------------------------------
// panel / quick ask
// ---------------------------------------------------------------------------

pub fn show_panel_impl(app: &AppHandle, tab: Option<&str>) {
    let mut window = app.get_webview_window("panel");
    if window.is_none() {
        // Lazy-create the panel on first use (config has create:false).
        if let Some(cfg) = app
            .config()
            .app
            .windows
            .iter()
            .find(|w| w.label == "panel")
            .cloned()
        {
            match tauri::WebviewWindowBuilder::from_config(app, &cfg).and_then(|b| b.build()) {
                Ok(built) => {
                    let close_target = built.clone();
                    built.on_window_event(move |event| {
                        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                            api.prevent_close();
                            let _ = close_target.hide();
                        }
                    });
                    window = Some(built);
                }
                Err(err) => {
                    let _ = app.emit(
                        "toast",
                        json!({ "kind": "error", "message": format!("打开面板失败：{err}") }),
                    );
                    return;
                }
            }
        }
    }
    let Some(win) = window else { return };
    if let Some(tab) = tab {
        if let Some(st) = app.try_state::<Arc<AppState>>() {
            *st.runtime.pending_panel_tab.lock().unwrap_or_else(|p| p.into_inner()) = Some(tab.to_string());
        }
        let _ = app.emit("panel-tab", json!({ "tab": tab }));
    }
    let _ = win.show();
    let _ = win.unminimize();
    let _ = win.set_focus();
}

#[tauri::command]
pub async fn show_panel(app: AppHandle, tab: Option<String>) {
    // Must be async: lazy window creation blocks on the main thread.
    show_panel_impl(&app, tab.as_deref());
}

#[tauri::command]
pub async fn open_panel_tab(app: AppHandle, tab: String) {
    show_panel_impl(&app, Some(&tab));
}

#[tauri::command]
pub fn hide_panel(app: AppHandle) {
    if let Some(win) = app.get_webview_window("panel") {
        let _ = win.hide();
    }
}

#[tauri::command]
pub fn set_panel_tab(app: AppHandle, tab: String) {
    let _ = app.emit("panel-tab", json!({ "tab": tab }));
}

#[tauri::command]
pub fn take_panel_tab(state: State<'_, Arc<AppState>>) -> Option<String> {
    state
        .runtime
        .pending_panel_tab
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .take()
}

#[tauri::command]
pub fn show_quick_ask(app: AppHandle, state: State<'_, Arc<AppState>>) {
    show_quick_ask_impl(&app, state.inner());
}

#[tauri::command]
pub fn hide_quick_ask(app: AppHandle, state: State<'_, Arc<AppState>>) {
    hide_quick_ask_impl(&app, state.inner());
}

// ---------------------------------------------------------------------------
// runtime status / autostart / dock actions
// ---------------------------------------------------------------------------

fn live2d_model_exists(path: &str) -> bool {
    let p = Path::new(path.trim());
    if p.is_file() {
        return p.file_name().map(|n| n.to_string_lossy().ends_with(".model3.json")).unwrap_or(false);
    }
    if p.is_dir() {
        if let Ok(rd) = std::fs::read_dir(p) {
            for entry in rd.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if name.ends_with(".model3.json") {
                    return true;
                }
                if entry.path().is_dir() {
                    if let Ok(inner) = std::fs::read_dir(entry.path()) {
                        if inner
                            .flatten()
                            .any(|e| e.file_name().to_string_lossy().ends_with(".model3.json"))
                        {
                            return true;
                        }
                    }
                }
            }
        }
    }
    false
}

#[tauri::command]
pub fn get_runtime_status(app: AppHandle, state: State<'_, Arc<AppState>>) -> Value {
    let st = state.inner();
    let settings = st.settings.load();
    let autostart = app.autolaunch().is_enabled().unwrap_or(settings.auto_start);
    json!({
        "fullscreen": {
            "active": st.runtime.fullscreen_active.load(Ordering::Relaxed) && st.runtime.policy() != "off",
            "mode": st.runtime.policy(),
            "locked": st.runtime.locked.load(Ordering::Relaxed),
        },
        "audioAvailable": st.audio.is_available(),
        "tts": st.tts.status(),
        "autostartEnabled": autostart,
        "live2dModelExists": live2d_model_exists(&settings.live2d_model_path),
        "vrmModelExists": Path::new(settings.vrm_model_path.trim()).is_file(),
    })
}

pub fn set_autostart_impl(app: &AppHandle, state: &Arc<AppState>, enabled: bool) -> Result<bool, String> {
    let manager = app.autolaunch();
    let result = if enabled { manager.enable() } else { manager.disable() };
    result.map_err(|e| format!("开机自启设置失败：{e}"))?;
    let new = state
        .settings
        .update(|s| s.auto_start = enabled)
        .map_err(|e| e.to_string())?;
    broadcast_settings(app, &new);
    tray::refresh_tray_checks(app, state);
    Ok(manager.is_enabled().unwrap_or(enabled))
}

#[tauri::command]
pub fn set_autostart(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    enabled: bool,
) -> Result<bool, String> {
    set_autostart_impl(&app, state.inner(), enabled)
}

#[tauri::command]
pub fn dock_action(app: AppHandle, state: State<'_, Arc<AppState>>, action: String) {
    let st = state.inner().clone();
    match action.as_str() {
        "headpat" => {
            st.runtime.touch_activity();
            let _ = app.emit("pet-command", json!({ "action": "HeadPat" }));
        }
        "focus" => {
            let active = st.focus.lock().unwrap_or_else(|p| p.into_inner()).timer.is_active();
            if active {
                focus_cancel_impl(&app, &st);
            } else {
                focus_start_impl(&app, &st, 25);
            }
        }
        "wardrobe" => {
            let _ = app.emit("overlay-card", json!({ "card": "wardrobe" }));
        }
        "ask" => show_quick_ask_impl(&app, &st),
        "mute" => tray::toggle_voice_impl(&app, &st),
        "clickthrough" => tray::toggle_force_click_through_impl(&app, &st),
        _ => {}
    }
}

#[tauri::command]
pub fn set_overlay_card(app: AppHandle, card: String) {
    let _ = app.emit("overlay-card", json!({ "card": card }));
}

// ---------------------------------------------------------------------------
// audio / speech
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn play_voice_line(state: State<'_, Arc<AppState>>, line: VoiceLinePayload, silent: Option<bool>) {
    state.runtime.touch_activity();
    state.speech.play_voice_line(line, silent.unwrap_or(false));
}

#[tauri::command]
pub fn speak_text(
    state: State<'_, Arc<AppState>>,
    text: String,
    source: Option<String>,
    id: Option<String>,
) -> String {
    state.runtime.touch_activity();
    state
        .speech
        .speak_text(&text, source.as_deref().unwrap_or("tts"), id)
}

#[tauri::command]
pub fn stop_speech(state: State<'_, Arc<AppState>>) {
    state.speech.stop_all();
}

#[tauri::command]
pub fn tts_status(state: State<'_, Arc<AppState>>) -> crate::audio::tts::TtsStatus {
    state.tts.status()
}

#[tauri::command]
pub fn tts_prewarm_forms(app: AppHandle, state: State<'_, Arc<AppState>>, form_id: String) {
    let tts = state.tts.clone();
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let lines = catalog::form_lines(&form_id);
        if lines.is_empty() {
            return;
        }
        let _ = tts.prewarm_form(&form_id, &lines).await;
        let _ = app.emit("tts-status", tts.status());
    });
}

// ---------------------------------------------------------------------------
// AI
// ---------------------------------------------------------------------------

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn ai_send(
    state: State<'_, Arc<AppState>>,
    request_id: String,
    input: String,
    mode: String,
    session_id: Option<i64>,
    speak: bool,
    surface: Option<String>,
) {
    state.runtime.touch_activity();
    state.chat.start(
        request_id,
        input,
        ChatMode::parse(&mode),
        session_id,
        speak,
        surface.unwrap_or_else(|| "bubble".to_string()),
    );
}

#[tauri::command]
pub fn ai_stop(state: State<'_, Arc<AppState>>, request_id: String) {
    state.chat.stop(&request_id);
}

#[tauri::command]
pub async fn ai_warmup(state: State<'_, Arc<AppState>>) -> Result<String, String> {
    state.chat.warm_up().await.map(|_| "连接正常".to_string()).map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// focus
// ---------------------------------------------------------------------------

pub fn focus_start_impl(app: &AppHandle, state: &Arc<AppState>, minutes: u64) -> FocusStatePayload {
    let now = now_ms();
    {
        let mut f = state.focus.lock().unwrap_or_else(|p| p.into_inner());
        let _ = f.timer.start_minutes(minutes, now);
        f.last_active = true;
        f.last_remaining_sec = f.timer.remaining_ms(now).div_ceil(1000);
        f.last_completed = false;
    }
    state.runtime.touch_activity();
    emit_focus(app, state, false);
    focus_payload(state, false)
}

pub fn focus_cancel_impl(app: &AppHandle, state: &Arc<AppState>) -> FocusStatePayload {
    {
        let mut f = state.focus.lock().unwrap_or_else(|p| p.into_inner());
        f.timer.cancel();
        f.last_active = false;
        f.last_remaining_sec = 0;
        f.last_completed = false;
    }
    emit_focus(app, state, false);
    focus_payload(state, false)
}

#[tauri::command]
pub fn focus_start(app: AppHandle, state: State<'_, Arc<AppState>>, minutes: u64) -> FocusStatePayload {
    focus_start_impl(&app, state.inner(), minutes)
}

#[tauri::command]
pub fn focus_cancel(app: AppHandle, state: State<'_, Arc<AppState>>) -> FocusStatePayload {
    focus_cancel_impl(&app, state.inner())
}

#[tauri::command]
pub fn focus_state(state: State<'_, Arc<AppState>>) -> FocusStatePayload {
    focus_payload(state.inner(), false)
}

// ---------------------------------------------------------------------------
// clipboard
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn read_clipboard(app: AppHandle) -> String {
    app.clipboard().read_text().unwrap_or_default()
}

#[tauri::command]
pub fn write_clipboard(app: AppHandle, text: String) -> Result<(), String> {
    app.clipboard()
        .write_text(text)
        .map_err(|e| format!("写入剪贴板失败：{e}"))
}

// ---------------------------------------------------------------------------
// database
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn db_list_sessions(state: State<'_, Arc<AppState>>) -> Result<Vec<ChatSession>, String> {
    state.db.list_sessions().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn db_create_session(state: State<'_, Arc<AppState>>, title: String) -> Result<ChatSession, String> {
    state.db.create_session(&title).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn db_rename_session(state: State<'_, Arc<AppState>>, id: i64, title: String) -> Result<(), String> {
    state.db.rename_session(id, &title).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn db_delete_session(state: State<'_, Arc<AppState>>, id: i64) -> Result<bool, String> {
    state.db.delete_session(id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn db_load_page(
    state: State<'_, Arc<AppState>>,
    session_id: i64,
    before_id: Option<i64>,
    count: Option<i64>,
) -> Result<HistoryPage, String> {
    state
        .db
        .load_page(session_id, before_id, count.unwrap_or(100))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn db_clear_session(state: State<'_, Arc<AppState>>, session_id: i64) -> Result<(), String> {
    state.db.clear_session(session_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn db_get_memories(state: State<'_, Arc<AppState>>) -> Result<Vec<Memory>, String> {
    state.db.get_memories().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn db_add_memory(
    state: State<'_, Arc<AppState>>,
    category: String,
    content: String,
    importance: i64,
) -> Result<Memory, String> {
    state
        .db
        .add_memory(&category, &content, importance)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn db_delete_memory(state: State<'_, Arc<AppState>>, id: i64) -> Result<bool, String> {
    state.db.delete_memory(id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn db_get_relationship(state: State<'_, Arc<AppState>>) -> Result<RelationshipState, String> {
    state.db.get_relationship().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn db_get_relationship_events(
    state: State<'_, Arc<AppState>>,
    limit: Option<i64>,
) -> Result<Vec<RelationshipEvent>, String> {
    state
        .db
        .get_relationship_events(limit.unwrap_or(30))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn db_record_interaction(
    state: State<'_, Arc<AppState>>,
    event_type: String,
    description: String,
) -> Result<RelationshipState, String> {
    let event_type = if event_type.trim().is_empty() { "Interaction".to_string() } else { event_type };
    let deltas = RelationshipDeltas { familiarity: 0.5, trust: 0.2, closeness: 0.5, initiative: 0.0 };
    state
        .db
        .apply_relationship_event(&event_type, &description, &deltas)
        .map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// P3 model file helpers
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn read_model_file(path: String) -> Result<tauri::ipc::Response, String> {
    let p = std::path::PathBuf::from(path.trim());
    let meta = std::fs::metadata(&p).map_err(|e| format!("无法读取模型文件：{e}"))?;
    if !meta.is_file() {
        return Err("模型路径不是文件".into());
    }
    if meta.len() > 250 * 1024 * 1024 {
        return Err("模型文件超过 250MB 限制".into());
    }
    let bytes = std::fs::read(&p).map_err(|e| format!("读取模型失败：{e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

fn copy_dir_recursive(src: &Path, dst: &Path, budget: &mut u64) -> Result<(), String> {
    std::fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for entry in std::fs::read_dir(src).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        let target = dst.join(entry.file_name());
        if path.is_dir() {
            copy_dir_recursive(&path, &target, budget)?;
        } else if path.is_file() {
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            *budget = budget.saturating_add(size);
            if *budget > 600 * 1024 * 1024 {
                return Err("Live2D 模型目录过大（超过 600MB）".into());
            }
            std::fs::copy(&path, &target).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn find_model3(dir: &Path, depth: usize) -> Option<std::path::PathBuf> {
    if depth > 2 {
        return None;
    }
    let rd = std::fs::read_dir(dir).ok()?;
    let mut subdirs = Vec::new();
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_file() && p.file_name().map(|n| n.to_string_lossy().ends_with(".model3.json")).unwrap_or(false) {
            return Some(p);
        }
        if p.is_dir() {
            subdirs.push(p);
        }
    }
    for d in subdirs {
        if let Some(found) = find_model3(&d, depth + 1) {
            return Some(found);
        }
    }
    None
}

/// Copy a user-selected Live2D model folder into app data so the asset
/// protocol can serve model3.json + relative textures to WebGL.
#[tauri::command]
pub fn import_live2d_model(source_dir: String) -> Result<String, String> {
    let src = std::path::PathBuf::from(source_dir.trim());
    if !src.is_dir() {
        return Err("请选择包含 .model3.json 的 Live2D 模型目录".into());
    }
    let model_file = find_model3(&src, 0).ok_or_else(|| "该目录下未找到 .model3.json".to_string())?;
    let rel_dir = model_file.parent().unwrap_or(&src);
    let rel_inside = rel_dir.strip_prefix(&src).ok().unwrap_or(Path::new(""));
    let name = src
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "model".into());
    let safe: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let target = crate::data::paths::data_dir().join("Live2D").join(if safe.is_empty() { "model".into() } else { safe });
    if target.exists() {
        let _ = std::fs::remove_dir_all(&target);
    }
    let mut budget = 0u64;
    copy_dir_recursive(&src, &target, &mut budget)?;
    let copied_model = target.join(rel_inside).join(model_file.file_name().unwrap());
    if !copied_model.is_file() {
        return Err("导入模型后未找到 model3.json".into());
    }
    Ok(copied_model.to_string_lossy().to_string())
}

// Unused import guard for helper modules referenced by tray/loops.
#[allow(dead_code)]
fn _keep_imports() {
    let _ = (compute_overlay_layout, pet_logical_size, emit_layout, clamp_inside);
}
