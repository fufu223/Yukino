pub mod ai;
pub mod audio;
pub mod commands;
pub mod data;
pub mod desktop;
pub mod domain;
pub mod state;

use crate::audio::engine::{AudioEngine, AudioEvent};
use crate::audio::speech::SpeechService;
use crate::audio::tts::TtsService;
use crate::data::db::Db;
use crate::data::paths;
use crate::data::settings::SettingsStore;
use crate::desktop::win32;
use crate::domain::ambient::AmbientEvaluator;
use crate::state::{
    apply_windows, apply_yield_state, initial_geometry, now_ms, AppState, FocusRuntime, Runtime,
};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{Emitter, Manager, RunEvent, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_autostart::ManagerExt as AutostartExt;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            commands::bootstrap,
            commands::get_settings,
            commands::patch_settings,
            commands::set_form_selection,
            commands::set_pet_scale,
            commands::set_force_click_through,
            commands::set_overlay_interactive,
            commands::set_pet_interactive,
            commands::start_pet_drag,
            commands::notify_pet_click,
            commands::report_user_activity,
            commands::recall_pet,
            commands::show_panel,
            commands::open_panel_tab,
            commands::hide_panel,
            commands::set_panel_tab,
            commands::take_panel_tab,
            commands::show_quick_ask,
            commands::hide_quick_ask,
            commands::get_runtime_status,
            commands::set_autostart,
            commands::dock_action,
            commands::set_overlay_card,
            commands::play_voice_line,
            commands::speak_text,
            commands::stop_speech,
            commands::tts_status,
            commands::tts_prewarm_forms,
            commands::ai_send,
            commands::ai_stop,
            commands::ai_warmup,
            commands::focus_start,
            commands::focus_cancel,
            commands::focus_state,
            commands::read_clipboard,
            commands::write_clipboard,
            commands::db_list_sessions,
            commands::db_create_session,
            commands::db_rename_session,
            commands::db_delete_session,
            commands::db_load_page,
            commands::db_clear_session,
            commands::db_get_memories,
            commands::db_add_memory,
            commands::db_delete_memory,
            commands::db_get_relationship,
            commands::db_get_relationship_events,
            commands::db_record_interaction,
            commands::read_model_file,
            commands::import_live2d_model,
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            let settings_store = Arc::new(SettingsStore::new(paths::settings_path()));
            let settings = settings_store.load();
            let db = Arc::new(Db::open(&paths::db_path()).unwrap_or_else(|err| {
                eprintln!("[db] open failed ({err}); using in-memory database");
                Db::open_in_memory().expect("in-memory sqlite")
            }));
            let audio = AudioEngine::new(if settings.enable_voice {
                settings.voice_volume as f32
            } else {
                0.0
            });
            let tts = Arc::new(TtsService::new(settings_store.clone()));
            let speech = Arc::new(SpeechService::new(
                handle.clone(),
                audio.clone(),
                tts.clone(),
                settings_store.clone(),
            ));
            let chat = Arc::new(crate::ai::chat::ChatService::new(
                handle.clone(),
                settings_store.clone(),
                db.clone(),
                speech.clone(),
            ));
            let runtime = Arc::new(Runtime::new(&settings));
            let geom = initial_geometry(&settings);
            let ambient = AmbientEvaluator::new(settings.enable_ambient_context, now_ms());
            let state = Arc::new(AppState {
                settings: settings_store,
                db,
                audio,
                tts,
                speech,
                chat,
                runtime,
                geom: std::sync::Mutex::new(geom),
                focus: std::sync::Mutex::new(FocusRuntime::default()),
                ambient: std::sync::Mutex::new(ambient),
            });
            app.manage(state.clone());

            // Windows are declared with `create: false` so the state above is
            // guaranteed to be managed before any webview can call `bootstrap`.
            for label in ["pet", "overlay", "quick-ask"] {
                if let Some(cfg) = app
                    .config()
                    .app
                    .windows
                    .iter()
                    .find(|w| w.label == label)
                    .cloned()
                {
                    match tauri::WebviewWindowBuilder::from_config(app.handle(), &cfg)
                        .and_then(|builder| builder.build())
                    {
                        Ok(_) => {}
                        Err(err) => eprintln!("[window] failed to create {label}: {err}"),
                    }
                }
            }

            // Native window styles: no-activate tool windows for pet + overlay.
            for label in ["pet", "overlay"] {
                if let Some(win) = app.get_webview_window(label) {
                    if let Ok(hwnd) = win.hwnd() {
                        win32::apply_no_activate(hwnd);
                        win32::set_topmost(hwnd, true);
                        win32::set_ignore_cursor_events_raw(hwnd, true);
                    }
                }
            }
            state.runtime.pet_ignore_events.store(true, Ordering::SeqCst);
            state.runtime.overlay_ignore_events.store(true, Ordering::SeqCst);
            // Quick-ask stays focusable (for typing) and is only shown on demand.
            apply_windows(&handle, &state);
            apply_yield_state(&handle, &state);

            // Close-to-hide for auxiliary windows; never destroy the pet/overlay.
            if let Some(panel) = app.get_webview_window("panel") {
                let panel_clone = panel.clone();
                panel.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = panel_clone.hide();
                    }
                });
            }
            if let Some(qa) = app.get_webview_window("quick-ask") {
                let qa_clone = qa.clone();
                let st_qa = state.clone();
                qa.on_window_event(move |event| match event {
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        let _ = qa_clone.hide();
                    }
                    WindowEvent::Focused(false) => {
                        // Clicking another app dismisses the capsule without
                        // yanking focus back.
                        let _ = qa_clone.hide();
                        *st_qa.runtime.prev_foreground.lock().unwrap_or_else(|p| p.into_inner()) = 0;
                    }
                    _ => {}
                });
            }
            for label in ["pet", "overlay"] {
                if let Some(win) = app.get_webview_window(label) {
                    let w = win.clone();
                    win.on_window_event(move |event| {
                        if let WindowEvent::CloseRequested { api, .. } = event {
                            api.prevent_close();
                            let _ = w.hide();
                        }
                    });
                }
            }

            // Tray, hotkeys, autostart sync.
            if let Err(err) = crate::desktop::tray::build_tray(&handle, &state) {
                eprintln!("[tray] build failed: {err}");
            }
            crate::desktop::hotkey::register_hotkeys(&handle, &state);
            if state.settings.load().auto_start {
                let manager = handle.autolaunch();
                if !manager.is_enabled().unwrap_or(false) {
                    let _ = manager.enable();
                }
            }
            crate::desktop::tray::refresh_tray_checks(&handle, &state);

            // Audio RMS forwarder (60Hz -> speech-level event for the waveform
            // and Live2D/VRM lip sync).
            {
                let app_fwd = handle.clone();
                let mut rx = state.audio.subscribe();
                tauri::async_runtime::spawn(async move {
                    loop {
                        match rx.recv().await {
                            Ok(AudioEvent::Level { id, rms, active }) => {
                                let _ = app_fwd.emit(
                                    "speech-level",
                                    serde_json::json!({
                                        "rms": rms,
                                        "active": active && rms > 0.002,
                                        "id": id,
                                    }),
                                );
                            }
                            Ok(_) => {}
                            Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                            Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                        }
                    }
                });
            }

            // Background GPT-SoVITS warm-up (never blocks Edge-TTS fallback).
            {
                let tts = state.tts.clone();
                let app_warm = handle.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = tts.warm_sovits().await;
                    let _ = app_warm.emit("tts-status", tts.status());
                });
            }

            crate::desktop::loops::start_loops(handle.clone(), state.clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Yukino v2")
        .run(|app_handle, event| {
            if let RunEvent::Exit = event {
                if let Some(state) = app_handle.try_state::<Arc<AppState>>() {
                    state.audio.shutdown();
                    let _ = tauri::async_runtime::block_on(state.tts.sovits.shutdown());
                }
            }
        });
}
