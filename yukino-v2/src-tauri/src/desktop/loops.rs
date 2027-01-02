//! Background loops: 30Hz global cursor/gaze broadcast, 1.5s fullscreen &
//! display monitor, focus timer tick, and the 30s ambient awareness check.

use crate::data::db::RelationshipDeltas;
use crate::desktop::drag::{cursor_safety, update_edge_peek};
use crate::desktop::fullscreen::decide_fullscreen;
use crate::desktop::win32;
use crate::domain::ambient::{classify_process, AmbientKind};
use crate::domain::geometry::Rect;
use crate::state::{
    apply_yield_state, emit_focus, now_ms, validate_geometry_on_display_change, AppState,
};
use chrono::Timelike;
use serde_json::json;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

pub fn start_loops(app: AppHandle, state: Arc<AppState>) {
    {
        let app = app.clone();
        let state = state.clone();
        std::thread::Builder::new()
            .name("yukino-cursor".into())
            .spawn(move || cursor_loop(app, state))
            .ok();
    }
    {
        let app = app.clone();
        let state = state.clone();
        std::thread::Builder::new()
            .name("yukino-fullscreen".into())
            .spawn(move || fullscreen_loop(app, state))
            .ok();
    }
    {
        let app = app.clone();
        let state = state.clone();
        tauri::async_runtime::spawn(async move { focus_loop(app, state).await });
    }
    {
        let app = app.clone();
        let state = state.clone();
        tauri::async_runtime::spawn(async move { ambient_loop(app, state).await });
    }
}

fn cursor_loop(app: AppHandle, state: Arc<AppState>) {
    loop {
        std::thread::sleep(Duration::from_millis(33));
        let cursor = win32::cursor_pos();
        let left_down = win32::left_button_down();
        let payload = {
            let geom = state.geom.lock().unwrap_or_else(|p| p.into_inner());
            let dpi = geom.dpi_scale.max(0.25);
            let pet = geom.pet_rect();
            let cx = geom.left as f64 + geom.width as f64 * 0.5;
            let cy = geom.top as f64 + geom.height as f64 * 0.42;
            let dx = (cursor.0 as f64 - cx) / dpi;
            let dy = (cursor.1 as f64 - cy) / dpi;
            let distance = (dx * dx + dy * dy).sqrt();
            let inside = distance <= 280.0;
            let (norm_x, norm_y) = if inside {
                ((dx / 280.0).clamp(-1.0, 1.0), (dy / 280.0).clamp(-1.0, 1.0))
            } else {
                (0.0, 0.0)
            };
            let overlay_x = (cursor.0 as f64 - geom.overlay.x as f64) / dpi;
            let overlay_y = (cursor.1 as f64 - geom.overlay.y as f64) / dpi;
            let pet_x = (cursor.0 as f64 - geom.left as f64) / dpi;
            let pet_y = (cursor.1 as f64 - geom.top as f64) / dpi;
            let inside_pet = pet.contains(cursor.0, cursor.1);
            (
                json!({
                    "screenX": cursor.0,
                    "screenY": cursor.1,
                    "petX": pet_x,
                    "petY": pet_y,
                    "overlayX": overlay_x,
                    "overlayY": overlay_y,
                    "dx": dx,
                    "dy": dy,
                    "normX": norm_x,
                    "normY": norm_y,
                    "distance": distance,
                    "insideGazeRadius": inside,
                    "leftButtonDown": left_down,
                    "timestamp": now_ms(),
                }),
                inside_pet,
            )
        };
        let _ = app.emit("cursor-state", payload.0);
        if left_down && payload.1 {
            state.runtime.touch_activity();
        }
        update_edge_peek(&app, &state, cursor);
        cursor_safety(&app, &state, cursor);
    }
}

fn fullscreen_loop(app: AppHandle, state: Arc<AppState>) {
    loop {
        std::thread::sleep(Duration::from_millis(1500));
        validate_geometry_on_display_change(&app, &state);
        let fg = win32::foreground_info();
        let notification_state = win32::query_notification_state();
        let locked = win32::is_lock_screen_foreground();
        let own_pid = std::process::id();
        let active = match fg.as_ref() {
            Some(info) => {
                let monitor = win32::monitor_for_rect(info.rect);
                decide_fullscreen(
                    info.rect,
                    monitor.monitor,
                    notification_state,
                    &info.process_name,
                    own_pid,
                    info.pid,
                    info.minimized,
                    info.visible,
                )
            }
            None => false,
        };
        let policy = state.settings.load().fullscreen_policy;
        let rt = &state.runtime;
        let prev_active = rt.fullscreen_active.swap(active, Ordering::SeqCst);
        let prev_locked = rt.locked.swap(locked, Ordering::SeqCst);
        let prev_policy = {
            let mut p = rt.fullscreen_policy.lock().unwrap_or_else(|e| e.into_inner());
            let old = p.clone();
            if *p != policy {
                *p = policy.clone();
            }
            old
        };
        if prev_active != active || prev_locked != locked || prev_policy != policy {
            apply_yield_state(&app, &state);
        } else {
            // Self-heal if the shell hid our topmost tool windows (e.g. Win+D).
            let should_show = !state.runtime.user_hidden.load(Ordering::Relaxed)
                && !state.runtime.locked.load(Ordering::Relaxed)
                && !(active && policy == "hide");
            if should_show && crate::state::is_any_main_window_hidden(&app) {
                apply_yield_state(&app, &state);
            }
        }
    }
}

pub fn focus_deltas_for_minutes(minutes: u64) -> RelationshipDeltas {
    let minutes = minutes.clamp(1, 240);
    match minutes {
        1..=5 => RelationshipDeltas { familiarity: 1.0, trust: 1.0, closeness: 1.0, initiative: 0.0 },
        6..=15 => RelationshipDeltas { familiarity: 2.0, trust: 1.0, closeness: 2.0, initiative: 0.0 },
        16..=30 => RelationshipDeltas { familiarity: 3.0, trust: 2.0, closeness: 3.0, initiative: 1.0 },
        31..=60 => RelationshipDeltas { familiarity: 5.0, trust: 3.0, closeness: 4.0, initiative: 1.0 },
        _ => RelationshipDeltas { familiarity: 6.0, trust: 4.0, closeness: 5.0, initiative: 1.0 },
    }
}

async fn focus_loop(app: AppHandle, state: Arc<AppState>) {
    loop {
        tokio::time::sleep(Duration::from_millis(250)).await;
        let now = now_ms();
        let mut completed: Option<u64> = None;
        let mut emit_normal = false;
        {
            let mut f = state.focus.lock().unwrap_or_else(|p| p.into_inner());
            if f.timer.is_active() && f.timer.take_completion(now) {
                let dur = f.timer.duration_ms();
                f.timer.finish();
                f.last_active = false;
                f.last_remaining_sec = 0;
                f.last_completed = true;
                completed = Some(dur / 60_000);
            } else {
                let active = f.timer.is_active();
                let remaining = if active { f.timer.remaining_ms(now).div_ceil(1000) } else { 0 };
                if active != f.last_active || (active && remaining != f.last_remaining_sec) {
                    f.last_active = active;
                    f.last_remaining_sec = remaining;
                    f.last_completed = false;
                    emit_normal = true;
                }
            }
        }
        if let Some(minutes) = completed {
            let minutes = minutes.max(1);
            let deltas = focus_deltas_for_minutes(minutes);
            let description = format!("完成 {minutes} 分钟专注陪伴");
            let _ = state
                .db
                .apply_relationship_event("FocusCompleted", &description, &deltas);
            let _ = app.emit(
                "focus-state",
                json!({
                    "active": false,
                    "durationSec": minutes * 60,
                    "remainingSec": 0,
                    "endsAtMs": now,
                    "progress": 1.0,
                    "completed": true,
                }),
            );
            let _ = app.emit("pet-command", json!({ "action": "FocusDone" }));
            state.runtime.touch_activity();
        } else if emit_normal {
            emit_focus(&app, &state, false);
        }
    }
}

async fn ambient_loop(app: AppHandle, state: Arc<AppState>) {
    loop {
        tokio::time::sleep(Duration::from_secs(30)).await;
        let settings = state.settings.load();
        let enabled = settings.enable_ambient_context;
        let now = now_ms();
        let runtime_activity = state.runtime.last_interaction_ms.load(Ordering::Relaxed);
        let mut ev = state.ambient.lock().unwrap_or_else(|p| p.into_inner());
        ev.set_enabled(enabled);
        if !enabled {
            continue;
        }
        if state.runtime.fullscreen_active.load(Ordering::Relaxed)
            || state.runtime.locked.load(Ordering::Relaxed)
            || state.runtime.user_hidden.load(Ordering::Relaxed)
        {
            continue;
        }
        ev.sync_interaction(runtime_activity);
        let fg = win32::foreground_info();
        let (kind, process) = match fg {
            Some(info) => (classify_process(&info.process_name), info.process_name),
            None => (classify_process(""), String::new()),
        };
        let hour = chrono::Local::now().hour();
        if let Some(kind) = ev.observe(now, hour, kind, &process) {
            let kind_str = match kind {
                AmbientKind::LateNightCode => "late-night-code",
                AmbientKind::WelcomeBack => "welcome-back",
            };
            let _ = app.emit("ambient-reminder", json!({ "kind": kind_str }));
        }
    }
}

/// Used by tests/tools: the current pet work area rectangle.
#[allow(dead_code)]
pub fn pet_work_rect(state: &AppState) -> Rect {
    state.geom.lock().unwrap_or_else(|p| p.into_inner()).work
}
