//! System tray: left-click recall, right-click full control menu.

use crate::desktop::win32;
use crate::domain::geometry::{default_pet_position, pet_logical_size};
use crate::state::{
    apply_force_click_through, apply_yield_state, emit_layout, AppState,
};
use serde_json::json;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::menu::{CheckMenuItem, IsMenuItem, MenuBuilder, MenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Wry};
use tauri_plugin_autostart::ManagerExt as AutostartExt;

pub const FORMS: [(&str, &str); 10] = [
    ("default", "默认 · 冬服西装"),
    ("summer_uniform", "夏季校服"),
    ("winter_shirt", "冬季白衬衫"),
    ("sweater_vest", "浅蓝针织背心"),
    ("twintail_dress", "双马尾连衣裙"),
    ("apron", "烹饪围裙"),
    ("burgundy_knit", "酒红针织裙"),
    ("orange_tshirt", "高马尾橘色T恤"),
    ("tuxedo", "高马尾燕尾服"),
    ("beret_date", "白色贝雷帽约会服"),
];

#[derive(Clone)]
pub struct TrayMenuHandles {
    pub clickthrough: CheckMenuItem<Wry>,
    pub voice: CheckMenuItem<Wry>,
    pub autostart: CheckMenuItem<Wry>,
    pub forms: Vec<(String, CheckMenuItem<Wry>)>,
}

pub fn build_tray(app: &AppHandle, state: &Arc<AppState>) -> tauri::Result<()> {
    let settings = state.settings.load();
    let autostart_on = app.autolaunch().is_enabled().unwrap_or(settings.auto_start);

    let recall = MenuItem::with_id(app, "tray-recall", "唤回雪乃", true, None::<&str>)?;
    let toggle = MenuItem::with_id(app, "tray-toggle", "显示 / 隐藏桌宠", true, None::<&str>)?;
    let clickthrough = CheckMenuItem::with_id(
        app,
        "tray-clickthrough",
        "强制穿透（半透明）",
        true,
        settings.click_through,
        None::<&str>,
    )?;
    let voice = CheckMenuItem::with_id(
        app,
        "tray-voice",
        "语音朗读",
        true,
        settings.enable_voice,
        None::<&str>,
    )?;

    let mut form_items: Vec<CheckMenuItem<Wry>> = Vec::new();
    for (id, label) in FORMS {
        let item = CheckMenuItem::with_id(
            app,
            format!("tray-form:{id}"),
            label,
            true,
            settings.pet_form_id.eq_ignore_ascii_case(id),
            None::<&str>,
        )?;
        form_items.push(item);
    }
    let form_refs: Vec<&dyn IsMenuItem<Wry>> = form_items
        .iter()
        .map(|i| i as &dyn IsMenuItem<Wry>)
        .collect();
    let forms_submenu = Submenu::with_id_and_items(app, "tray-forms", "换装", true, &form_refs)?;

    let focus_items: Vec<MenuItem<Wry>> = [
        ("tray-focus:5", "专注 5 分钟"),
        ("tray-focus:15", "专注 15 分钟"),
        ("tray-focus:25", "专注 25 分钟"),
        ("tray-focus:45", "专注 45 分钟"),
    ]
    .iter()
    .map(|(id, text)| MenuItem::with_id(app, *id, *text, true, None::<&str>))
    .collect::<tauri::Result<Vec<_>>>()?;
    let cancel = MenuItem::with_id(app, "tray-focus-cancel", "取消专注", true, None::<&str>)?;
    let mut focus_refs: Vec<&dyn IsMenuItem<Wry>> =
        focus_items.iter().map(|i| i as &dyn IsMenuItem<Wry>).collect();
    focus_refs.push(&cancel as &dyn IsMenuItem<Wry>);
    let focus_submenu = Submenu::with_id_and_items(app, "tray-focus", "专注陪伴", true, &focus_refs)?;

    let wardrobe = MenuItem::with_id(app, "tray-wardrobe", "打开衣橱", true, None::<&str>)?;
    let settings_item = MenuItem::with_id(app, "tray-settings", "打开设置", true, None::<&str>)?;
    let autostart = CheckMenuItem::with_id(
        app,
        "tray-autostart",
        "开机自启",
        true,
        autostart_on,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "tray-quit", "退出 Yukino", true, None::<&str>)?;

    let menu = MenuBuilder::new(app)
        .item(&recall)
        .item(&toggle)
        .separator()
        .item(&clickthrough)
        .item(&voice)
        .separator()
        .item(&forms_submenu)
        .item(&focus_submenu)
        .separator()
        .item(&wardrobe)
        .item(&settings_item)
        .item(&autostart)
        .separator()
        .item(&quit)
        .build()?;

    let tray = TrayIconBuilder::with_id("yukino-tray")
        .icon(tauri::include_image!("icons/tray.png"))
        .tooltip("Yukino v2 · 雪之下雪乃")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            let id = event.id().as_ref().to_string();
            let state = app.state::<Arc<AppState>>().inner().clone();
            handle_menu_event(app, &state, &id);
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle().clone();
                let state = app.state::<Arc<AppState>>().inner().clone();
                recall_pet_impl(&app, &state);
            }
        })
        .build(app)?;
    let _ = tray;

    *state.runtime.tray.lock().unwrap_or_else(|p| p.into_inner()) = Some(TrayMenuHandles {
        clickthrough,
        voice,
        autostart,
        forms: FORMS
            .iter()
            .zip(form_items.into_iter())
            .map(|((id, _), item)| (id.to_string(), item))
            .collect(),
    });
    Ok(())
}

pub fn refresh_tray_checks(app: &AppHandle, state: &Arc<AppState>) {
    let settings = state.settings.load();
    let autostart_on = app.autolaunch().is_enabled().unwrap_or(settings.auto_start);
    let guard = state.runtime.tray.lock().unwrap_or_else(|p| p.into_inner());
    if let Some(handles) = guard.as_ref() {
        let _ = handles.clickthrough.set_checked(settings.click_through);
        let _ = handles.voice.set_checked(settings.enable_voice);
        let _ = handles.autostart.set_checked(autostart_on);
        for (id, item) in &handles.forms {
            let _ = item.set_checked(settings.pet_form_id.eq_ignore_ascii_case(id));
        }
    }
}

pub fn handle_menu_event(app: &AppHandle, state: &Arc<AppState>, id: &str) {
    if let Some(form_id) = id.strip_prefix("tray-form:") {
        let _ = crate::commands::select_form_impl(app, state, form_id, Some(false), Some(true));
        return;
    }
    if let Some(minutes) = id.strip_prefix("tray-focus:") {
        if let Ok(minutes) = minutes.parse::<u64>() {
            crate::commands::focus_start_impl(app, state, minutes);
        }
        return;
    }
    match id {
        "tray-recall" => recall_pet_impl(app, state),
        "tray-toggle" => toggle_visibility_impl(app, state),
        "tray-clickthrough" => toggle_force_click_through_impl(app, state),
        "tray-voice" => toggle_voice_impl(app, state),
        "tray-focus-cancel" => {
            crate::commands::focus_cancel_impl(app, state);
        }
        "tray-wardrobe" => {
            let app2 = app.clone();
            tauri::async_runtime::spawn(async move {
                crate::commands::show_panel_impl(&app2, Some("wardrobe"));
            });
        }
        "tray-settings" => {
            let app2 = app.clone();
            tauri::async_runtime::spawn(async move {
                crate::commands::show_panel_impl(&app2, Some("settings"));
            });
        }
        "tray-autostart" => {
            let next = !app.autolaunch().is_enabled().unwrap_or(false);
            let _ = crate::commands::set_autostart_impl(app, state, next);
        }
        "tray-quit" => quit_app(app, state),
        _ => {}
    }
}

pub fn toggle_visibility_impl(app: &AppHandle, state: &Arc<AppState>) {
    state.runtime.user_hidden.fetch_xor(true, Ordering::SeqCst);
    let now_hidden = state.runtime.user_hidden.load(Ordering::SeqCst);
    apply_yield_state(app, state);
    let _ = app.emit("pet-visibility", json!({ "visible": !now_hidden }));
    refresh_tray_checks(app, state);
}

pub fn toggle_force_click_through_impl(app: &AppHandle, state: &Arc<AppState>) {
    let next = !state.runtime.force_click_through.load(Ordering::SeqCst);
    if let Ok(settings) = state.settings.update(|s| s.click_through = next) {
        let _ = settings;
    }
    apply_force_click_through(app, state, next);
    refresh_tray_checks(app, state);
}

pub fn toggle_voice_impl(app: &AppHandle, state: &Arc<AppState>) {
    let next = !state.settings.load().enable_voice;
    if let Ok(settings) = state.settings.update(|s| s.enable_voice = next) {
        state.audio.set_volume(if next { settings.voice_volume as f32 } else { 0.0 });
        if !next {
            state.speech.stop_all();
        }
        let _ = app.emit("settings-updated", crate::commands::redacted_settings(&settings));
    }
    refresh_tray_checks(app, state);
}

pub fn quit_app(app: &AppHandle, state: &Arc<AppState>) {
    state.audio.shutdown();
    let app = app.clone();
    let state = state.clone();
    tauri::async_runtime::spawn(async move {
        state.tts.sovits.shutdown().await;
        app.exit(0);
    });
}

/// Recall pet: show, undock / clamp on-screen, raise topmost and emit a jump cue.
pub fn recall_pet_impl(app: &AppHandle, state: &Arc<AppState>) {
    state.runtime.user_hidden.store(false, Ordering::SeqCst);
    let primary = win32::primary_monitor();
    let mut repositioned = false;
    {
        let mut geom = state.geom.lock().unwrap_or_else(|p| p.into_inner());
        let monitors = win32::all_monitors();
        let works: Vec<_> = monitors.iter().map(|m| m.work).collect();
        let rect = geom.pet_rect();
        let mut on_screen = false;
        for w in &works {
            let (ow, oh) = rect.overlap(w);
            if ow >= 48 && oh >= 48 {
                on_screen = true;
                break;
            }
        }
        if geom.docked_edge.is_some() || !on_screen {
            let scale = geom.scale;
            let dpi = primary.scale();
            let (lw, lh) = pet_logical_size(scale);
            let w = (lw * dpi).round() as i32;
            let h = (lh * dpi).round() as i32;
            let (x, y) = default_pet_position(primary.work, (w, h), (36.0 * dpi) as i32);
            geom.left = x;
            geom.top = y;
            geom.width = w;
            geom.height = h;
            geom.dpi_scale = dpi;
            geom.work = primary.work;
            geom.scale = scale;
            geom.docked_edge = None;
            geom.peeked = false;
            repositioned = true;
        } else {
            let (x, y) = crate::domain::geometry::clamp_inside(&rect, geom.work);
            if x != geom.left || y != geom.top {
                geom.left = x;
                geom.top = y;
                repositioned = true;
            }
        }
    }
    if repositioned {
        let geom = state.geom.lock().unwrap_or_else(|p| p.into_inner()).clone();
        let _ = state.settings.update(|s| {
            s.pet_docked_edge.clear();
            s.pet_left = Some(geom.left);
            s.pet_top = Some(geom.top);
        });
        crate::state::apply_windows(app, state);
        crate::state::emit_dock_state(app, None, false);
    } else {
        emit_layout(app, state);
    }
    apply_yield_state(app, state);
    if let Some(win) = app.get_webview_window("pet") {
        if let Ok(hwnd) = win.hwnd() {
            win32::set_topmost(hwnd, true);
        }
    }
    if let Some(win) = app.get_webview_window("overlay") {
        if let Ok(hwnd) = win.hwnd() {
            win32::set_topmost(hwnd, true);
        }
    }
    state.runtime.touch_activity();
    let _ = app.emit("pet-command", json!({ "action": "RecallJump" }));
    let _ = app.emit("pet-visibility", json!({ "visible": true }));
}
