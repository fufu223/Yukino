//! Global hotkeys + quick-ask capsule window positioning.

use crate::desktop::win32;
use crate::state::AppState;
use serde_json::json;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

pub const HOTKEY_QUICK_ASK: &str = "Alt+Space";
pub const HOTKEY_TRANSLATE: &str = "Ctrl+Shift+Y";
pub const HOTKEY_CLICK_THROUGH: &str = "Alt+Shift+P";

const QUICK_ASK_WIDTH: f64 = 440.0;
const QUICK_ASK_HEIGHT: f64 = 76.0;

pub fn register_hotkeys(app: &AppHandle, state: &Arc<AppState>) {
    let gs = app.global_shortcut();

    let app_qa = app.clone();
    let st_qa = state.clone();
    if let Err(err) = gs.on_shortcut(HOTKEY_QUICK_ASK, move |_app, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            toggle_quick_ask_impl(&app_qa, &st_qa);
        }
    }) {
        eprintln!("[hotkey] {HOTKEY_QUICK_ASK} unavailable: {err}");
    }

    let app_tr = app.clone();
    let st_tr = state.clone();
    if let Err(err) = gs.on_shortcut(HOTKEY_TRANSLATE, move |_app, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            crate::desktop::clipboard::translate_selection_and_speak(&app_tr, &st_tr);
        }
    }) {
        eprintln!("[hotkey] {HOTKEY_TRANSLATE} unavailable: {err}");
    }

    let app_ct = app.clone();
    let st_ct = state.clone();
    if let Err(err) = gs.on_shortcut(HOTKEY_CLICK_THROUGH, move |_app, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            crate::desktop::tray::toggle_force_click_through_impl(&app_ct, &st_ct);
        }
    }) {
        eprintln!("[hotkey] {HOTKEY_CLICK_THROUGH} unavailable: {err}");
    }
}

pub fn toggle_quick_ask_impl(app: &AppHandle, state: &Arc<AppState>) {
    let Some(win) = app.get_webview_window("quick-ask") else { return };
    if win.is_visible().unwrap_or(false) {
        hide_quick_ask_impl(app, state);
    } else {
        show_quick_ask_impl(app, state);
    }
}

pub fn show_quick_ask_impl(app: &AppHandle, state: &Arc<AppState>) {
    let Some(win) = app.get_webview_window("quick-ask") else { return };
    // Remember the current foreground window so we can restore focus on close.
    if let Some(info) = win32::foreground_info() {
        if info.pid != std::process::id() {
            *state.runtime.prev_foreground.lock().unwrap_or_else(|p| p.into_inner()) = info.hwnd;
        }
    }
    let (x, y, w, h) = {
        let geom = state.geom.lock().unwrap_or_else(|p| p.into_inner());
        let dpi = geom.dpi_scale.max(0.25);
        let w = (QUICK_ASK_WIDTH * dpi).round() as i32;
        let h = (QUICK_ASK_HEIGHT * dpi).round() as i32;
        let work = geom.work;
        let center_x = geom.left + geom.width / 2;
        let mut x = center_x - w / 2;
        let mut y = geom.top - h - (10.0 * dpi).round() as i32;
        if y < work.top {
            // Not enough room above: place just below the pet instead.
            y = geom.top + geom.height + (10.0 * dpi).round() as i32;
        }
        let max_x = (work.right - w).max(work.left);
        let max_y = (work.bottom - h).max(work.top);
        x = x.clamp(work.left, max_x);
        y = y.clamp(work.top, max_y);
        (x, y, w, h)
    };
    let _ = win.set_size(PhysicalSize::new(w as u32, h as u32));
    let _ = win.set_position(PhysicalPosition::new(x, y));
    let _ = win.set_always_on_top(true);
    let _ = win.show();
    let _ = win.set_focus();
    state.runtime.touch_activity();
    let _ = app.emit("quick-ask-open", json!({}));
}

pub fn hide_quick_ask_impl(app: &AppHandle, state: &Arc<AppState>) {
    if let Some(win) = app.get_webview_window("quick-ask") {
        let _ = win.hide();
    }
    let prev = {
        let mut guard = state.runtime.prev_foreground.lock().unwrap_or_else(|p| p.into_inner());
        std::mem::replace(&mut *guard, 0)
    };
    if prev != 0 {
        // Restore the app the user was working in before Alt+Space.
        win32::bring_to_foreground(win32::raw_hwnd(prev));
    }
}
