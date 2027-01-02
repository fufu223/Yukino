//! Thin, panic-free wrappers around the Win32 APIs used by Yukino v2.
#![allow(dead_code)]

use crate::domain::geometry::Rect;
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, POINT, RECT};
use windows::Win32::Graphics::Gdi::{
    EnumDisplayMonitors, GetMonitorInfoW, MonitorFromPoint, MonitorFromWindow, HDC, HMONITOR,
    MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, GetDpiForWindow, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS,
    KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_C, VK_CONTROL, VK_LBUTTON,
};
use windows::Win32::UI::Shell::SHQueryUserNotificationState;
use windows::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetWindowLongPtrW, GetWindowRect, GetWindowThreadProcessId, IsIconic,
    IsWindowVisible, SetForegroundWindow, SetWindowLongPtrW, SetWindowPos, ShowWindow,
    GWL_EXSTYLE, HWND_NOTOPMOST, HWND_TOPMOST, MONITORINFOF_PRIMARY, SWP_FRAMECHANGED,
    SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SW_HIDE, SW_SHOWNOACTIVATE,
    WINDOW_EX_STYLE, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct MonitorRect {
    pub monitor: Rect,
    pub work: Rect,
    pub primary: bool,
    pub dpi: u32,
}

impl MonitorRect {
    pub fn scale(&self) -> f64 {
        if self.dpi == 0 {
            1.0
        } else {
            self.dpi as f64 / 96.0
        }
    }
}

fn rect_from_win(rect: RECT) -> Rect {
    Rect::from_edges(rect.left, rect.top, rect.right, rect.bottom)
}

unsafe extern "system" fn enum_monitor_proc(
    monitor: HMONITOR,
    _hdc: HDC,
    _rect: *mut RECT,
    lparam: LPARAM,
) -> windows::core::BOOL {
    let list = &mut *(lparam.0 as *mut Vec<MonitorRect>);
    if let Some(info) = monitor_info(monitor) {
        list.push(info);
    }
    windows::core::BOOL(1)
}

fn monitor_info(monitor: HMONITOR) -> Option<MonitorRect> {
    if monitor.is_invalid() {
        return None;
    }
    unsafe {
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(monitor, &mut info).as_bool() {
            return None;
        }
        let mut dpi_x = 96u32;
        let mut dpi_y = 96u32;
        let _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y);
        Some(MonitorRect {
            monitor: rect_from_win(info.rcMonitor),
            work: rect_from_win(info.rcWork),
            primary: (info.dwFlags & MONITORINFOF_PRIMARY) != 0,
            dpi: if dpi_x == 0 { 96 } else { dpi_x },
        })
    }
}

pub fn all_monitors() -> Vec<MonitorRect> {
    let mut list: Vec<MonitorRect> = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(
            None,
            None,
            Some(enum_monitor_proc),
            LPARAM((&mut list as *mut Vec<MonitorRect>) as isize),
        );
    }
    if list.is_empty() {
        // Extremely defensive fallback; EnumDisplayMonitors should always work.
        list.push(MonitorRect {
            monitor: Rect::new(0, 0, 1920, 1080),
            work: Rect::new(0, 0, 1920, 1040),
            primary: true,
            dpi: 96,
        });
    }
    list
}

pub fn primary_monitor() -> MonitorRect {
    let monitors = all_monitors();
    monitors
        .iter()
        .find(|m| m.primary)
        .copied()
        .unwrap_or(monitors[0])
}

pub fn monitor_at_point(x: i32, y: i32) -> MonitorRect {
    unsafe {
        let monitor = MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST);
        monitor_info(monitor).unwrap_or_else(primary_monitor)
    }
}

pub fn monitor_for_window(hwnd: HWND) -> MonitorRect {
    unsafe {
        let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        monitor_info(monitor).unwrap_or_else(primary_monitor)
    }
}

/// Pick the monitor with the largest overlap with `rect` (fallback nearest point).
pub fn monitor_for_rect(rect: Rect) -> MonitorRect {
    let monitors = all_monitors();
    let mut best: Option<(i64, MonitorRect)> = None;
    for m in &monitors {
        let (ow, oh) = rect.overlap(&m.monitor);
        let area = ow as i64 * oh as i64;
        if area > 0 && best.map(|(b, _)| area > b).unwrap_or(true) {
            best = Some((area, *m));
        }
    }
    if let Some((_, m)) = best {
        return m;
    }
    let (cx, cy) = rect.center();
    monitor_at_point(cx, cy)
}

pub fn dpi_scale_for_window(hwnd: HWND) -> f64 {
    unsafe {
        let dpi = GetDpiForWindow(hwnd);
        if dpi == 0 {
            1.0
        } else {
            dpi as f64 / 96.0
        }
    }
}

/// Apply `WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW` so the window never steals focus
/// or appears in Alt+Tab. Keeps any existing styles (e.g. layered).
pub fn apply_no_activate(hwnd: HWND) {
    unsafe {
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let new_ex = WINDOW_EX_STYLE(ex as u32 | WS_EX_NOACTIVATE.0 | WS_EX_TOOLWINDOW.0);
        if new_ex.0 as isize != ex {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_ex.0 as isize);
            let _ = SetWindowPos(
                hwnd,
                None,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
    }
}

pub fn show_no_activate(hwnd: HWND) {
    unsafe {
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    }
}

pub fn show_window(hwnd: HWND) {
    unsafe {
        let _ = ShowWindow(hwnd, windows::Win32::UI::WindowsAndMessaging::SW_SHOW);
    }
}

pub fn hide_window(hwnd: HWND) {
    unsafe {
        let _ = ShowWindow(hwnd, SW_HIDE);
    }
}

pub fn move_window_raw(hwnd: HWND, x: i32, y: i32) {
    unsafe {
        let _ = SetWindowPos(
            hwnd,
            None,
            x,
            y,
            0,
            0,
            SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
        );
    }
}

pub fn bring_to_foreground(hwnd: HWND) {
    if hwnd.0.is_null() {
        return;
    }
    unsafe {
        let _ = SetForegroundWindow(hwnd);
    }
}

/// Toggle click-through directly via Win32, preserving every other extended
/// style (NOACTIVATE / TOOLWINDOW / LAYERED / TOPMOST) and visibility.
///
/// We intentionally do NOT use Tauri/Tao's `set_ignore_cursor_events` here:
/// Tao rewrites the whole GWL_EXSTYLE and re-applies its internal VISIBLE flag,
/// which is false for windows shown via `ShowWindow(SW_SHOWNOACTIVATE)` — that
/// would hide the pet the moment the cursor touches it.
pub fn set_ignore_cursor_events_raw(hwnd: HWND, ignore: bool) {
    unsafe {
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        let new_ex = if ignore {
            ex | WS_EX_TRANSPARENT.0 | WS_EX_LAYERED.0
        } else {
            // Keep WS_EX_LAYERED: it is part of the transparent composition
            // setup; only WS_EX_TRANSPARENT controls hit-testing.
            ex & !WS_EX_TRANSPARENT.0
        };
        if new_ex != ex {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_ex as isize);
            let _ = SetWindowPos(
                hwnd,
                None,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
    }
}

pub fn is_window_visible(hwnd: HWND) -> bool {
    unsafe { IsWindowVisible(hwnd).as_bool() }
}

pub fn set_topmost(hwnd: HWND, topmost: bool) {
    unsafe {
        let _ = SetWindowPos(
            hwnd,
            Some(if topmost { HWND_TOPMOST } else { HWND_NOTOPMOST }),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
}

pub fn cursor_pos() -> (i32, i32) {
    unsafe {
        let mut pt = POINT::default();
        if windows::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut pt).is_ok() {
            (pt.x, pt.y)
        } else {
            (0, 0)
        }
    }
}

pub fn left_button_down() -> bool {
    unsafe { (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16 & 0x8000) != 0 }
}

pub fn query_notification_state() -> i32 {
    unsafe { SHQueryUserNotificationState().map(|s| s.0).unwrap_or(0) }
}

#[derive(Clone, Debug)]
pub struct ForegroundInfo {
    pub hwnd: isize,
    pub pid: u32,
    pub process_name: String,
    pub rect: Rect,
    pub minimized: bool,
    pub visible: bool,
}

pub fn process_name_for_pid(pid: u32) -> String {
    if pid == 0 {
        return String::new();
    }
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return String::new();
        };
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let result = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            windows::core::PWSTR(buf.as_mut_ptr()),
            &mut len,
        );
        let _ = CloseHandle(handle);
        if result.is_err() || len == 0 {
            return String::new();
        }
        let full = String::from_utf16_lossy(&buf[..len as usize]);
        full.rsplit(['\\', '/']).next().unwrap_or(&full).to_string()
    }
}

pub fn foreground_info() -> Option<ForegroundInfo> {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return None;
        }
        let mut rect = RECT::default();
        let _ = GetWindowRect(hwnd, &mut rect);
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        Some(ForegroundInfo {
            hwnd: hwnd.0 as isize,
            pid,
            process_name: process_name_for_pid(pid),
            rect: rect_from_win(rect),
            minimized: IsIconic(hwnd).as_bool(),
            visible: IsWindowVisible(hwnd).as_bool(),
        })
    }
}

/// Best-effort lock-screen detection: the lock screen is hosted by LockApp.exe
/// / LogonUI.exe. Combined with fullscreen polling (1.5s) this pauses rendering.
pub fn is_lock_screen_foreground() -> bool {
    match foreground_info() {
        Some(info) => {
            let name = info.process_name.to_ascii_lowercase();
            name == "lockapp.exe" || name == "logonui.exe"
        }
        None => true,
    }
}

/// Send Ctrl+C to the current foreground window (used by the selection
/// translation hotkey to copy selected text into the clipboard).
pub fn send_ctrl_c() -> bool {
    fn key(vk: VIRTUAL_KEY, up: bool) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: if up {
                        KEYEVENTF_KEYUP
                    } else {
                        KEYBD_EVENT_FLAGS(0)
                    },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }
    let inputs = [
        key(VK_CONTROL, false),
        key(VK_C, false),
        key(VK_C, true),
        key(VK_CONTROL, true),
    ];
    unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) == inputs.len() as u32 }
}

/// Native handle helpers used by Tauri windows.
pub fn raw_hwnd(hwnd: isize) -> HWND {
    HWND(hwnd as *mut core::ffi::c_void)
}

pub fn hwnd_raw(hwnd: HWND) -> isize {
    hwnd.0 as isize
}
