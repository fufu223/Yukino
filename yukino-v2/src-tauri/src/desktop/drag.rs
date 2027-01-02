//! Manual drag loop + edge docking/peeking. Driving the drag from Rust with
//! global cursor polling works on WS_EX_NOACTIVATE transparent windows and
//! gives us exact velocity for the spring physics.

use crate::desktop::win32;
use crate::domain::geometry::{
    clamp_inside, compute_overlay_layout, docked_position, edge_peek_near, peek_position,
    snap_edge, Rect,
};
use crate::state::{
    apply_pet_interactive, apply_windows, emit_dock_state, emit_layout, now_ms, AppState,
};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// Start a manual drag. Returns immediately; the loop runs on a worker thread.
pub fn start_pet_drag(app: AppHandle, state: Arc<AppState>) {
    let rt = &state.runtime;
    if rt.force_click_through.load(Ordering::Relaxed) || rt.dragging.load(Ordering::Relaxed) {
        return;
    }
    // Undock before dragging so the pet can be pulled away from the edge.
    {
        let mut geom = state.geom.lock().unwrap_or_else(|p| p.into_inner());
        if geom.docked_edge.is_some() {
            geom.docked_edge = None;
            geom.peeked = false;
            let rect = geom.pet_rect();
            let (l, t) = clamp_inside(&rect, geom.work);
            geom.left = l;
            geom.top = t;
        }
    }
    rt.dragging.store(true, Ordering::SeqCst);
    rt.touch_activity();
    let _ = state.settings.update(|s| s.pet_docked_edge.clear());
    apply_pet_interactive(&app, &state, false);
    emit_dock_state(&app, None, false);
    emit_layout(&app, &state);

    let start_cursor = win32::cursor_pos();
    let (start_left, start_top, pet_hwnd, overlay_hwnd) = {
        let geom = state.geom.lock().unwrap_or_else(|p| p.into_inner());
        // Raw isize handles are Send; reconstruct HWND inside the drag thread.
        let pet_hwnd = app
            .get_webview_window("pet")
            .and_then(|w| w.hwnd().ok())
            .map(win32::hwnd_raw);
        let overlay_hwnd = app
            .get_webview_window("overlay")
            .and_then(|w| w.hwnd().ok())
            .map(win32::hwnd_raw);
        (geom.left, geom.top, pet_hwnd, overlay_hwnd)
    };
    let _ = app.emit("pet-drag", serde_json::json!({ "phase": "start" }));
    std::thread::Builder::new()
        .name("yukino-drag".into())
        .spawn(move || {
            drag_loop(
                app,
                state,
                start_cursor,
                start_left,
                start_top,
                pet_hwnd,
                overlay_hwnd,
            );
        })
        .ok();
}

#[allow(clippy::too_many_arguments)]
fn drag_loop(
    app: AppHandle,
    state: Arc<AppState>,
    start_cursor: (i32, i32),
    start_left: i32,
    start_top: i32,
    pet_hwnd_raw: Option<isize>,
    overlay_hwnd_raw: Option<isize>,
) {
    let pet_hwnd = pet_hwnd_raw.map(win32::raw_hwnd);
    let overlay_hwnd = overlay_hwnd_raw.map(win32::raw_hwnd);
    let started = Instant::now();
    let mut prev = (start_left, start_top);
    let mut prev_time = Instant::now();
    let mut smooth_vx = 0.0f64;
    let mut smooth_vy = 0.0f64;
    let mut last_emit = Instant::now() - Duration::from_secs(1);
    let mut last_layout = Instant::now() - Duration::from_secs(1);
    let mut last_cursor;

    loop {
        std::thread::sleep(Duration::from_millis(8));
        let cursor = win32::cursor_pos();
        last_cursor = cursor;
        let elapsed = started.elapsed();
        let down = win32::left_button_down();
        if !down && elapsed >= Duration::from_millis(25) {
            break;
        }
        let dx = cursor.0 - start_cursor.0;
        let dy = cursor.1 - start_cursor.1;
        let new_left = start_left + dx;
        let new_top = start_top + dy;
        let now = Instant::now();
        let dt = now.duration_since(prev_time).as_secs_f64().max(0.001);
        prev_time = now;
        let dpi = state
            .geom
            .lock()
            .map(|g| g.dpi_scale)
            .unwrap_or(1.0);
        let vx = ((new_left - prev.0) as f64 / dpi) / dt;
        let vy = ((new_top - prev.1) as f64 / dpi) / dt;
        smooth_vx = smooth_vx * 0.55 + vx * 0.45;
        smooth_vy = smooth_vy * 0.55 + vy * 0.45;
        prev = (new_left, new_top);

        let overlay = {
            let mut geom = state.geom.lock().unwrap_or_else(|p| p.into_inner());
            geom.left = new_left;
            geom.top = new_top;
            let pet_rect = geom.pet_rect();
            let overlay = compute_overlay_layout(pet_rect, geom.work, geom.dpi_scale);
            geom.overlay = overlay.clone();
            overlay
        };
        if let Some(hwnd) = pet_hwnd {
            win32::move_window_raw(hwnd, new_left, new_top);
        }
        if let Some(hwnd) = overlay_hwnd {
            win32::move_window_raw(hwnd, overlay.x, overlay.y);
        }
        if last_emit.elapsed() >= Duration::from_millis(33) {
            last_emit = Instant::now();
            let _ = app.emit(
                "pet-drag",
                serde_json::json!({
                    "phase": "move",
                    "vx": smooth_vx,
                    "vy": smooth_vy,
                }),
            );
        }
        if last_layout.elapsed() >= Duration::from_millis(66) {
            last_layout = Instant::now();
            emit_layout(&app, &state);
        }
    }

    // Drag finished: snap to screen edge (18 logical px) or clamp on-screen.
    let monitor = win32::monitor_at_point(last_cursor.0, last_cursor.1);
    let rt = &state.runtime;
    rt.dragging.store(false, Ordering::SeqCst);
    let (edge, left, top, w, h, dpi, work) = {
        let mut geom = state.geom.lock().unwrap_or_else(|p| p.into_inner());
        let dpi = geom.dpi_scale;
        let work = monitor.work;
        let w = geom.width;
        let h = geom.height;
        let pet_rect = Rect::new(geom.left, geom.top, w, h);
        let edge = snap_edge(pet_rect, work, (18.0 * dpi).round() as i32);
        let (left, top) = match edge {
            Some(e) => docked_position(e, work, w, h, geom.top),
            None => clamp_inside(&pet_rect, work),
        };
        geom.work = work;
        geom.docked_edge = edge;
        geom.peeked = false;
        geom.left = left;
        geom.top = top;
        (edge, left, top, w, h, dpi, work)
    };
    let _ = (w, h, dpi, work);
    if edge.is_some() {
        let edge_str = edge.map(|e| e.as_str()).unwrap_or("");
        let _ = state.settings.update(|s| {
            s.pet_docked_edge = edge_str.to_string();
            s.pet_left = Some(left);
            s.pet_top = Some(top);
        });
    } else {
        let _ = state.settings.update(|s| {
            s.pet_docked_edge.clear();
            s.pet_left = Some(left);
            s.pet_top = Some(top);
        });
    }
    apply_windows(&app, &state);
    emit_dock_state(&app, edge, false);
    let _ = app.emit(
        "pet-drag",
        serde_json::json!({
            "phase": "end",
            "snappedEdge": edge.map(|e| e.as_str()).unwrap_or(""),
        }),
    );
    // Let the cursor loop re-enable hit testing after landing.
    apply_pet_interactive(&app, &state, false);
    rt.touch_activity();
    let _ = now_ms();
}

/// Called from the 30Hz cursor loop while docked: peek in when the cursor
/// approaches the edge (<=60px) and retract when it leaves.
pub fn update_edge_peek(app: &AppHandle, state: &Arc<AppState>, cursor: (i32, i32)) {
    if state.runtime.dragging.load(Ordering::Relaxed) {
        return;
    }
    let action = {
        let mut geom = state.geom.lock().unwrap_or_else(|p| p.into_inner());
        let Some(edge) = geom.docked_edge else { return };
        let near = edge_peek_near(edge, cursor, geom.work, geom.top, geom.height);
        if near == geom.peeked {
            return;
        }
        geom.peeked = near;
        let (x, y) = if near {
            peek_position(edge, geom.work, geom.width, geom.height, geom.top)
        } else {
            docked_position(edge, geom.work, geom.width, geom.height, geom.top)
        };
        geom.left = x;
        geom.top = y;
        Some((edge, near))
    };
    if let Some((edge, near)) = action {
        apply_windows(app, state);
        emit_dock_state(app, Some(edge), near);
    }
}

/// One-shot cursor safety: if the pointer leaves the pet window while it is
/// interactive, switch back to click-through until the frontend re-enables it.
pub fn cursor_safety(app: &AppHandle, state: &Arc<AppState>, cursor: (i32, i32)) {
    let rt = &state.runtime;
    if rt.dragging.load(Ordering::Relaxed) {
        return;
    }
    let (pet_inside, overlay_inside) = {
        let geom = state.geom.lock().unwrap_or_else(|p| p.into_inner());
        let pet = geom.pet_rect();
        let overlay = Rect::new(geom.overlay.x, geom.overlay.y, geom.overlay.width, geom.overlay.height);
        (pet.contains(cursor.0, cursor.1), overlay.contains(cursor.0, cursor.1))
    };
    if !pet_inside && rt.pet_interactive.load(Ordering::Relaxed) {
        apply_pet_interactive(app, state, false);
    }
    if !overlay_inside && rt.overlay_interactive.load(Ordering::Relaxed) {
        crate::state::apply_overlay_interactive(app, state, false);
    }
}
