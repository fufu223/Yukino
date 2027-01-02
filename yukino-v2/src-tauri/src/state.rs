//! Shared application state, window geometry and yield/visibility helpers.

use crate::ai::chat::ChatService;
use crate::audio::engine::AudioEngine;
use crate::audio::speech::SpeechService;
use crate::audio::tts::TtsService;
use crate::data::db::Db;
use crate::data::settings::{AppSettings, SettingsStore};
use crate::desktop::win32;
use crate::domain::ambient::AmbientEvaluator;
use crate::domain::focus::FocusTimer;
use crate::domain::geometry::{
    clamp_pet_position, compute_overlay_layout, docked_position, peek_position,
    pet_logical_size, DockEdge, OverlayLayout, Rect,
};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize};

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Clone, Debug)]
pub struct GeometryState {
    pub left: i32,
    pub top: i32,
    pub width: i32,
    pub height: i32,
    pub dpi_scale: f64,
    pub work: Rect,
    pub scale: f64,
    pub docked_edge: Option<DockEdge>,
    pub peeked: bool,
    pub overlay: OverlayLayout,
}

impl GeometryState {
    pub fn pet_rect(&self) -> Rect {
        Rect::new(self.left, self.top, self.width, self.height)
    }
    pub fn logical_size(&self) -> (f64, f64) {
        (self.width as f64 / self.dpi_scale, self.height as f64 / self.dpi_scale)
    }
}

pub struct FocusRuntime {
    pub timer: FocusTimer,
    pub last_remaining_sec: u64,
    pub last_active: bool,
    pub last_completed: bool,
}

impl Default for FocusRuntime {
    fn default() -> Self {
        Self {
            timer: FocusTimer::new(),
            last_remaining_sec: 0,
            last_active: false,
            last_completed: false,
        }
    }
}

pub struct Runtime {
    pub user_hidden: AtomicBool,
    pub force_click_through: AtomicBool,
    pub pet_interactive: AtomicBool,
    pub overlay_interactive: AtomicBool,
    pub pet_ignore_events: AtomicBool,
    pub overlay_ignore_events: AtomicBool,
    pub fullscreen_active: AtomicBool,
    pub fullscreen_hidden: AtomicBool,
    pub locked: AtomicBool,
    pub dragging: AtomicBool,
    pub last_interaction_ms: AtomicU64,
    pub fullscreen_policy: Mutex<String>,
    pub prev_foreground: Mutex<isize>,
    pub pending_panel_tab: Mutex<Option<String>>,
    pub tray: Mutex<Option<crate::desktop::tray::TrayMenuHandles>>,
    pub monitor_signature: Mutex<Vec<Rect>>,
    pub last_focus_emit: Mutex<Instant>,
}

impl Runtime {
    pub fn new(settings: &AppSettings) -> Self {
        Self {
            user_hidden: AtomicBool::new(false),
            force_click_through: AtomicBool::new(settings.click_through),
            pet_interactive: AtomicBool::new(false),
            overlay_interactive: AtomicBool::new(false),
            pet_ignore_events: AtomicBool::new(true),
            overlay_ignore_events: AtomicBool::new(true),
            fullscreen_active: AtomicBool::new(false),
            // Starts "hidden" so the first apply_yield_state() performs the
            // initial no-activate ShowWindow for the pet + overlay windows.
            fullscreen_hidden: AtomicBool::new(true),
            locked: AtomicBool::new(false),
            dragging: AtomicBool::new(false),
            last_interaction_ms: AtomicU64::new(now_ms()),
            fullscreen_policy: Mutex::new(settings.fullscreen_policy.clone()),
            prev_foreground: Mutex::new(0),
            pending_panel_tab: Mutex::new(None),
            tray: Mutex::new(None),
            monitor_signature: Mutex::new(Vec::new()),
            last_focus_emit: Mutex::new(Instant::now()),
        }
    }

    pub fn touch_activity(&self) {
        self.last_interaction_ms.store(now_ms(), Ordering::Relaxed);
    }

    pub fn policy(&self) -> String {
        self.fullscreen_policy
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "hide".to_string())
    }
}

pub struct AppState {
    pub settings: Arc<SettingsStore>,
    pub db: Arc<Db>,
    pub audio: AudioEngine,
    pub tts: Arc<TtsService>,
    pub speech: Arc<SpeechService>,
    pub chat: Arc<ChatService>,
    pub runtime: Arc<Runtime>,
    pub geom: Mutex<GeometryState>,
    pub focus: Mutex<FocusRuntime>,
    pub ambient: Mutex<AmbientEvaluator>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PetLayoutState {
    pub overlay: OverlayLayout,
    pub pet_logical_width: f64,
    pub pet_logical_height: f64,
    pub scale: f64,
    pub docked_edge: String,
    pub peeked: bool,
    pub force_click_through: bool,
    pub visible: bool,
    pub fullscreen_active: bool,
    pub fullscreen_mode: String,
    pub paused: bool,
    pub pause_reason: String,
    pub dragging: bool,
    pub form_id: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FullscreenStatePayload {
    pub active: bool,
    pub mode: String,
    pub locked: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusStatePayload {
    pub active: bool,
    pub duration_sec: u64,
    pub remaining_sec: u64,
    pub ends_at_ms: u64,
    pub progress: f64,
    pub completed: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DockStatePayload {
    pub edge: String,
    pub peeked: bool,
}

pub fn pet_physical_size(scale: f64, dpi: f64) -> (i32, i32) {
    let (lw, lh) = pet_logical_size(scale);
    (
        (lw * dpi).round().max(1.0) as i32,
        (lh * dpi).round().max(1.0) as i32,
    )
}

pub fn initial_geometry(settings: &AppSettings) -> GeometryState {
    let monitors = win32::all_monitors();
    let primary = monitors.iter().find(|m| m.primary).copied().unwrap_or_else(win32::primary_monitor);
    let works: Vec<Rect> = monitors.iter().map(|m| m.work).collect();
    let saved = match (settings.pet_left, settings.pet_top) {
        (Some(l), Some(t)) => Some((l, t)),
        _ => None,
    };
    let docked = DockEdge::from_str(&settings.pet_docked_edge);
    let scale = settings.pet_scale.clamp(0.75, 2.0);

    let monitor = if let Some((l, t)) = saved {
        win32::monitor_at_point(l + 90, t + 100)
    } else {
        primary
    };
    let dpi = monitor.scale();
    let (w, h) = pet_physical_size(scale, dpi);

    let (left, top, edge, peeked) = if let (Some(edge), Some((_, y))) = (docked, saved) {
        let (x, y) = docked_position(edge, monitor.work, w, h, y);
        (x, y, Some(edge), false)
    } else {
        let (x, y) = clamp_pet_position(saved, (w, h), &works, primary.work, (36.0 * dpi) as i32);
        (x, y, None, false)
    };
    let pet_rect = Rect::new(left, top, w, h);
    let overlay = compute_overlay_layout(pet_rect, monitor.work, dpi);
    GeometryState {
        left,
        top,
        width: w,
        height: h,
        dpi_scale: dpi,
        work: monitor.work,
        scale,
        docked_edge: edge,
        peeked,
        overlay,
    }
}

pub fn yield_decision(state: &AppState) -> (bool, bool, bool, &'static str) {
    let rt = &state.runtime;
    let policy = rt.policy();
    if rt.locked.load(Ordering::Relaxed) {
        return (true, false, true, "locked");
    }
    if rt.fullscreen_active.load(Ordering::Relaxed) && policy != "off" {
        if policy == "clickthrough" {
            return (false, true, true, "fullscreen");
        }
        return (true, false, true, "fullscreen");
    }
    if rt.user_hidden.load(Ordering::Relaxed) {
        return (true, false, true, "hidden");
    }
    (false, false, false, "none")
}

pub fn layout_payload(state: &AppState) -> PetLayoutState {
    let geom = state.geom.lock().unwrap_or_else(|p| p.into_inner()).clone();
    let settings = state.settings.load();
    let rt = &state.runtime;
    let (_, _clickthrough, paused, reason) = yield_decision(state);
    let (lw, lh) = geom.logical_size();
    let policy = rt.policy();
    let active = rt.fullscreen_active.load(Ordering::Relaxed) && policy != "off";
    PetLayoutState {
        overlay: geom.overlay.clone(),
        pet_logical_width: lw,
        pet_logical_height: lh,
        scale: geom.scale,
        docked_edge: geom.docked_edge.map(|e| e.as_str().to_string()).unwrap_or_default(),
        peeked: geom.peeked,
        force_click_through: rt.force_click_through.load(Ordering::Relaxed),
        visible: !rt.user_hidden.load(Ordering::Relaxed) && !rt.fullscreen_hidden.load(Ordering::Relaxed),
        fullscreen_active: active,
        fullscreen_mode: policy,
        paused,
        pause_reason: reason.to_string(),
        dragging: rt.dragging.load(Ordering::Relaxed),
        form_id: settings.pet_form_id,
    }
}

pub fn emit_layout(app: &AppHandle, state: &AppState) {
    let payload = layout_payload(state);
    let _ = app.emit("pet-layout", payload);
    let _ = app.emit(
        "fullscreen-state",
        FullscreenStatePayload {
            active: state.runtime.fullscreen_active.load(Ordering::Relaxed)
                && state.runtime.policy() != "off",
            mode: state.runtime.policy(),
            locked: state.runtime.locked.load(Ordering::Relaxed),
        },
    );
}

/// Push geometry to the native pet + overlay windows and broadcast layout.
pub fn apply_windows(app: &AppHandle, state: &AppState) {
    let (left, top, width, height, overlay) = {
        let mut geom = state.geom.lock().unwrap_or_else(|p| p.into_inner());
        let pet_rect = geom.pet_rect();
        let overlay = compute_overlay_layout(pet_rect, geom.work, geom.dpi_scale);
        geom.overlay = overlay.clone();
        (geom.left, geom.top, geom.width, geom.height, overlay)
    };
    if let Some(win) = app.get_webview_window("pet") {
        let _ = win.set_size(PhysicalSize::new(width.max(1) as u32, height.max(1) as u32));
        let _ = win.set_position(PhysicalPosition::new(left, top));
    }
    if let Some(win) = app.get_webview_window("overlay") {
        let _ = win.set_size(PhysicalSize::new(overlay.width.max(1) as u32, overlay.height.max(1) as u32));
        let _ = win.set_position(PhysicalPosition::new(overlay.x, overlay.y));
    }
    emit_layout(app, state);
}

/// Move only the native windows during a drag (no layout event).
pub fn move_windows_fast(app: &AppHandle, state: &AppState) {
    let (left, top, overlay) = {
        let mut geom = state.geom.lock().unwrap_or_else(|p| p.into_inner());
        let pet_rect = geom.pet_rect();
        let overlay = compute_overlay_layout(pet_rect, geom.work, geom.dpi_scale);
        geom.overlay = overlay.clone();
        (geom.left, geom.top, overlay)
    };
    if let Some(win) = app.get_webview_window("pet") {
        let _ = win.set_position(PhysicalPosition::new(left, top));
    }
    if let Some(win) = app.get_webview_window("overlay") {
        let _ = win.set_size(PhysicalSize::new(overlay.width.max(1) as u32, overlay.height.max(1) as u32));
        let _ = win.set_position(PhysicalPosition::new(overlay.x, overlay.y));
    }
}

fn set_click_through_raw(app: &AppHandle, label: &str, ignore: bool) {
    if let Some(win) = app.get_webview_window(label) {
        if let Ok(hwnd) = win.hwnd() {
            win32::set_ignore_cursor_events_raw(hwnd, ignore);
        }
    }
}

pub fn apply_pet_interactive(app: &AppHandle, state: &AppState, interactive: bool) {
    let rt = &state.runtime;
    let (hide, clickthrough, _, _) = yield_decision(state);
    let allow = interactive
        && !hide
        && !clickthrough
        && !rt.force_click_through.load(Ordering::Relaxed)
        && !rt.dragging.load(Ordering::Relaxed);
    let ignore = !allow;
    if rt.pet_ignore_events.swap(ignore, Ordering::SeqCst) != ignore {
        set_click_through_raw(app, "pet", ignore);
    }
    rt.pet_interactive.store(allow, Ordering::Relaxed);
}

pub fn apply_overlay_interactive(app: &AppHandle, state: &AppState, interactive: bool) {
    let rt = &state.runtime;
    let (hide, clickthrough, _, _) = yield_decision(state);
    let allow = interactive
        && !hide
        && !clickthrough
        && !rt.force_click_through.load(Ordering::Relaxed);
    let ignore = !allow;
    if rt.overlay_ignore_events.swap(ignore, Ordering::SeqCst) != ignore {
        set_click_through_raw(app, "overlay", ignore);
    }
    rt.overlay_interactive.store(allow, Ordering::Relaxed);
}

/// Hide/show pet+overlay windows according to user/fullscreen/lock state.
pub fn apply_yield_state(app: &AppHandle, state: &AppState) {
    let rt = &state.runtime;
    let (hide, clickthrough, _paused, _reason) = yield_decision(state);
    rt.fullscreen_hidden.store(hide, Ordering::SeqCst);
    if let Some(win) = app.get_webview_window("pet") {
        if let Ok(hwnd) = win.hwnd() {
            if hide {
                win32::hide_window(hwnd);
            } else {
                // Always re-show: "Show Desktop" (Win+D) and other shell actions
                // can hide topmost tool windows behind our back.
                win32::apply_no_activate(hwnd);
                win32::set_topmost(hwnd, true);
                win32::show_no_activate(hwnd);
            }
        }
    }
    if let Some(win) = app.get_webview_window("overlay") {
        if let Ok(hwnd) = win.hwnd() {
            if hide {
                win32::hide_window(hwnd);
            } else {
                win32::apply_no_activate(hwnd);
                win32::set_topmost(hwnd, true);
                win32::show_no_activate(hwnd);
            }
        }
    }
    if hide || clickthrough {
        // Force click-through while hidden / fullscreen-clickthrough.
        rt.pet_ignore_events.store(true, Ordering::SeqCst);
        rt.overlay_ignore_events.store(true, Ordering::SeqCst);
        set_click_through_raw(app, "pet", true);
        set_click_through_raw(app, "overlay", true);
        rt.pet_interactive.store(false, Ordering::Relaxed);
        rt.overlay_interactive.store(false, Ordering::Relaxed);
    } else if !hide {
        apply_pet_interactive(app, state, false);
        apply_overlay_interactive(app, state, false);
    }
    emit_layout(app, state);
}

pub fn is_any_main_window_hidden(app: &AppHandle) -> bool {
    for label in ["pet", "overlay"] {
        if let Some(win) = app.get_webview_window(label) {
            if let Ok(hwnd) = win.hwnd() {
                if !win32::is_window_visible(hwnd) {
                    return true;
                }
            }
        }
    }
    false
}

pub fn apply_force_click_through(app: &AppHandle, state: &AppState, enabled: bool) {
    state.runtime.force_click_through.store(enabled, Ordering::SeqCst);
    apply_pet_interactive(app, state, false);
    apply_overlay_interactive(app, state, false);
    let _ = app.emit("force-click-through", serde_json::json!({ "enabled": enabled }));
    emit_layout(app, state);
}

pub fn focus_payload(state: &AppState, completed: bool) -> FocusStatePayload {
    let f = state.focus.lock().unwrap_or_else(|p| p.into_inner());
    let now = now_ms();
    let remaining_ms = f.timer.remaining_ms(now);
    FocusStatePayload {
        active: f.timer.is_active(),
        duration_sec: f.timer.duration_ms() / 1000,
        remaining_sec: remaining_ms.div_ceil(1000),
        ends_at_ms: f.timer.ends_ms(),
        progress: f.timer.progress(now),
        completed,
    }
}

pub fn emit_focus(app: &AppHandle, state: &AppState, completed: bool) {
    let payload = focus_payload(state, completed);
    let _ = app.emit("focus-state", payload);
}

pub fn emit_dock_state(app: &AppHandle, edge: Option<DockEdge>, peeked: bool) {
    let _ = app.emit(
        "dock-state",
        DockStatePayload {
            edge: edge.map(|e| e.as_str().to_string()).unwrap_or_default(),
            peeked,
        },
    );
}

/// Re-validate geometry after a display configuration change or DPI change.
pub fn validate_geometry_on_display_change(app: &AppHandle, state: &AppState) {
    let monitors = win32::all_monitors();
    let works: Vec<Rect> = monitors.iter().map(|m| m.work).collect();
    let changed = {
        let mut sig = state.runtime.monitor_signature.lock().unwrap_or_else(|p| p.into_inner());
        let changed = *sig != works;
        if changed {
            *sig = works.clone();
        }
        changed
    };
    if !changed {
        return;
    }
    let primary = monitors.iter().find(|m| m.primary).copied().unwrap_or_else(win32::primary_monitor);
    let mut geom = state.geom.lock().unwrap_or_else(|p| p.into_inner());
    let old_rect = geom.pet_rect();
    let monitor = win32::monitor_for_rect(old_rect);
    let new_dpi = monitor.scale();
    let (nw, nh) = pet_physical_size(geom.scale, new_dpi);
    // Preserve feet anchor across DPI/size changes.
    let anchor_x = geom.left + geom.width / 2;
    let anchor_bottom = geom.top + geom.height;
    let mut nl = anchor_x - nw / 2;
    let mut nt = anchor_bottom - nh;
    let (cl, ct) = clamp_pet_position(
        Some((nl, nt)),
        (nw, nh),
        &works,
        primary.work,
        (36.0 * new_dpi) as i32,
    );
    nl = cl;
    nt = ct;
    if let Some(edge) = geom.docked_edge {
        let (x, y) = if geom.peeked {
            peek_position(edge, monitor.work, nw, nh, nt)
        } else {
            docked_position(edge, monitor.work, nw, nh, nt)
        };
        nl = x;
        nt = y;
    }
    geom.left = nl;
    geom.top = nt;
    geom.width = nw;
    geom.height = nh;
    geom.dpi_scale = new_dpi;
    geom.work = monitor.work;
    drop(geom);
    apply_windows(app, state);
    if let Ok(s) = state.settings.set_pet_position(nl, nt) {
        let _ = s;
    }
}
