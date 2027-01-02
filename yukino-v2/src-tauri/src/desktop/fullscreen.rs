//! Fullscreen / presentation auto-hide detection (pure decision + Win32 glue).
use crate::domain::geometry::Rect;

pub const TOLERANCE_PX: i32 = 2;

/// `SHQueryUserNotificationState` values we care about.
pub const QUNS_BUSY: i32 = 2;
pub const QUNS_RUNNING_D3D_FULL_SCREEN: i32 = 3;
pub const QUNS_PRESENTATION_MODE: i32 = 4;
pub const QUNS_QUIET_TIME: i32 = 6;

fn is_excluded_process(process_name: &str) -> bool {
    matches!(
        process_name.to_ascii_lowercase().as_str(),
        "explorer.exe"
            | "searchhost.exe"
            | "shellexperiencehost.exe"
            | "startmenuexperiencehost.exe"
            | "textinputhost.exe"
            | "lockapp.exe"
            | "logonui.exe"
            | "dwm.exe"
    )
}

pub fn covers_monitor(window_rect: Rect, monitor_rect: Rect, tolerance: i32) -> bool {
    window_rect.left <= monitor_rect.left + tolerance
        && window_rect.top <= monitor_rect.top + tolerance
        && window_rect.right >= monitor_rect.right - tolerance
        && window_rect.bottom >= monitor_rect.bottom - tolerance
        && window_rect.width() >= monitor_rect.width() - tolerance * 2
        && window_rect.height() >= monitor_rect.height() - tolerance * 2
}

/// Decide whether the foreground window represents a fullscreen video, game or
/// presentation that should make the pet yield.
#[allow(clippy::too_many_arguments)]
pub fn decide_fullscreen(
    foreground_rect: Rect,
    monitor_rect: Rect,
    notification_state: i32,
    foreground_process: &str,
    own_pid: u32,
    foreground_pid: u32,
    minimized: bool,
    visible: bool,
) -> bool {
    if minimized || !visible || foreground_pid == 0 || foreground_pid == own_pid {
        return false;
    }
    if is_excluded_process(foreground_process) {
        return false;
    }
    if notification_state == QUNS_QUIET_TIME {
        return false;
    }
    let covers = covers_monitor(foreground_rect, monitor_rect, TOLERANCE_PX);
    if matches!(notification_state, QUNS_RUNNING_D3D_FULL_SCREEN | QUNS_PRESENTATION_MODE) {
        return true;
    }
    covers
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mon() -> Rect {
        Rect::new(0, 0, 1920, 1080)
    }

    #[test]
    fn detects_exact_and_oversized_fullscreen_windows() {
        assert!(covers_monitor(Rect::new(0, 0, 1920, 1080), mon(), 2));
        assert!(covers_monitor(Rect::new(-1, 0, 1922, 1081), mon(), 2));
        assert!(!covers_monitor(Rect::new(0, 0, 1920, 1000), mon(), 2));
        assert!(!covers_monitor(Rect::new(0, 0, 1600, 900), mon(), 2));
        // Borderless windowed fullscreen at 1px offset still counts.
        assert!(covers_monitor(Rect::new(1, 1, 1921, 1081), mon(), 2));
    }

    #[test]
    fn borderless_fullscreen_video_is_detected_even_when_state_is_accepting_notifications() {
        let state = 5; // QUNS_ACCEPTS_NOTIFICATIONS
        assert!(decide_fullscreen(
            Rect::new(0, 0, 1920, 1080),
            mon(),
            state,
            "chrome.exe",
            100,
            200,
            false,
            true
        ));
        assert!(!decide_fullscreen(
            Rect::new(100, 100, 1500, 900),
            mon(),
            state,
            "chrome.exe",
            100,
            200,
            false,
            true
        ));
    }

    #[test]
    fn d3d_fullscreen_and_presentation_mode_trigger() {
        assert!(decide_fullscreen(
            Rect::new(0, 0, 1920, 1080),
            mon(),
            QUNS_RUNNING_D3D_FULL_SCREEN,
            "game.exe",
            1,
            2,
            false,
            true
        ));
        assert!(decide_fullscreen(
            Rect::new(0, 0, 1920, 1080),
            mon(),
            QUNS_PRESENTATION_MODE,
            "powerpnt.exe",
            1,
            2,
            false,
            true
        ));
    }

    #[test]
    fn own_process_shell_lock_screen_and_minimized_are_ignored() {
        let full = Rect::new(0, 0, 1920, 1080);
        assert!(!decide_fullscreen(full, mon(), 3, "yukino-v2.exe", 100, 100, false, true));
        assert!(!decide_fullscreen(full, mon(), 3, "explorer.exe", 100, 200, false, true));
        assert!(!decide_fullscreen(full, mon(), 3, "lockapp.exe", 100, 200, false, true));
        assert!(!decide_fullscreen(full, mon(), 3, "game.exe", 100, 200, true, true));
        assert!(!decide_fullscreen(full, mon(), 3, "game.exe", 100, 200, false, false));
        assert!(!decide_fullscreen(full, mon(), QUNS_QUIET_TIME, "game.exe", 100, 200, false, true));
    }
}
