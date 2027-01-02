//! Pure, local-only ambient awareness policy (no network, no persistence of
//! process names). Emits at most one restrained reminder per >=45 minutes and
//! never during quiet hours (02:00-06:59).

pub const MIN_COOLDOWN_MS: u64 = 45 * 60 * 1000;
pub const IDLE_WELCOME_BACK_MS: u64 = 45 * 60 * 1000;
pub const QUIET_START_HOUR: u32 = 2;
pub const QUIET_END_HOUR: u32 = 7;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AmbientKind {
    LateNightCode,
    WelcomeBack,
}

impl AmbientKind {
    pub fn as_str(self) -> &'static str {
        match self {
            AmbientKind::LateNightCode => "late-night-code",
            AmbientKind::WelcomeBack => "welcome-back",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ForegroundKind {
    CodeEditor,
    Browser,
    Document,
    OurApp,
    Other,
}

pub fn classify_process(process_name: &str) -> ForegroundKind {
    let name = process_name.to_ascii_lowercase();
    let stem = name.strip_suffix(".exe").unwrap_or(&name);
    match stem {
        "code" | "code - insiders" | "cursor" | "windsurf" | "zed" | "sublime_text" | "notepad++"
        | "idea64" | "pycharm64" | "webstorm64" | "clion64" | "goland64" | "devenv"
        | "androidstudio64" | "rider64" | "fleet" => ForegroundKind::CodeEditor,
        "chrome" | "msedge" | "firefox" | "brave" | "opera" | "arc" | "vivaldi" => ForegroundKind::Browser,
        "winword" | "excel" | "powerpnt" | "notion" | "obsidian" | "wps" | "wpp" | "et"
        | "acrord32" | "sumatrapdf" | "typora" | "logseq" => ForegroundKind::Document,
        "yukino-v2" | "yukino" => ForegroundKind::OurApp,
        _ => ForegroundKind::Other,
    }
}

pub fn is_quiet_hour(hour: u32) -> bool {
    (QUIET_START_HOUR..QUIET_END_HOUR).contains(&(hour % 24))
}

pub fn is_deep_night(hour: u32) -> bool {
    let h = hour % 24;
    h >= 23 || h < QUIET_START_HOUR
}

pub struct AmbientEvaluator {
    enabled: bool,
    cooldown_ms: u64,
    last_emit_ms: Option<u64>,
    last_interaction_ms: u64,
    welcome_back_armed: bool,
}

impl AmbientEvaluator {
    pub fn new(enabled: bool, now_ms: u64) -> Self {
        Self {
            enabled,
            cooldown_ms: MIN_COOLDOWN_MS,
            last_emit_ms: None,
            last_interaction_ms: now_ms,
            welcome_back_armed: true,
        }
    }

    pub fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
        if !enabled {
            self.last_emit_ms = None;
        }
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled
    }

    /// Record real user interaction (click, typing, drag, quick ask...).
    pub fn report_interaction(&mut self, now_ms: u64) {
        self.last_interaction_ms = now_ms;
        self.welcome_back_armed = true;
    }

    /// Sync from the shared runtime timestamp without re-arming when nothing
    /// newer happened (used by the background loop).
    pub fn sync_interaction(&mut self, ms: u64) {
        if ms > self.last_interaction_ms {
            self.last_interaction_ms = ms;
            self.welcome_back_armed = true;
        }
    }

    pub fn observe(
        &mut self,
        now_ms: u64,
        local_hour: u32,
        foreground: ForegroundKind,
        foreground_process: &str,
    ) -> Option<AmbientKind> {
        if !self.enabled || foreground == ForegroundKind::OurApp {
            return None;
        }
        if is_quiet_hour(local_hour) {
            return None;
        }
        if let Some(last) = self.last_emit_ms {
            if now_ms.saturating_sub(last) < self.cooldown_ms {
                return None;
            }
        }

        let mut kind: Option<AmbientKind> = None;
        // 1) Deep-night coding (23:00-01:59), only for editors.
        if is_deep_night(local_hour) && foreground == ForegroundKind::CodeEditor {
            kind = Some(AmbientKind::LateNightCode);
        }
        // 2) Coming back after >=45 minutes away.
        if kind.is_none()
            && self.welcome_back_armed
            && now_ms.saturating_sub(self.last_interaction_ms) >= IDLE_WELCOME_BACK_MS
        {
            kind = Some(AmbientKind::WelcomeBack);
        }

        if let Some(k) = kind {
            self.last_emit_ms = Some(now_ms);
            if k == AmbientKind::WelcomeBack {
                self.welcome_back_armed = false;
                // Start a fresh idle window so we don't immediately re-fire
                // after the cooldown if the user still hasn't touched anything.
                self.last_interaction_ms = now_ms;
            }
            // Process name is intentionally not included in the event.
            let _ = foreground_process;
            Some(k)
        } else {
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_common_processes() {
        assert_eq!(classify_process("Code.exe"), ForegroundKind::CodeEditor);
        assert_eq!(classify_process("idea64.exe"), ForegroundKind::CodeEditor);
        assert_eq!(classify_process("chrome.exe"), ForegroundKind::Browser);
        assert_eq!(classify_process("WINWORD.EXE"), ForegroundKind::Document);
        assert_eq!(classify_process("yukino-v2.exe"), ForegroundKind::OurApp);
        assert_eq!(classify_process("explorer.exe"), ForegroundKind::Other);
    }

    #[test]
    fn disabled_never_emits() {
        let mut ev = AmbientEvaluator::new(false, 0);
        assert_eq!(ev.observe(60 * 60 * 1000, 23, ForegroundKind::CodeEditor, "Code.exe"), None);
    }

    #[test]
    fn deep_night_coding_emits_and_respects_45_min_cooldown() {
        let mut ev = AmbientEvaluator::new(true, 0);
        let t0 = 1000;
        assert_eq!(
            ev.observe(t0, 23, ForegroundKind::CodeEditor, "Code.exe"),
            Some(AmbientKind::LateNightCode)
        );
        // 44m59s later: still cooling down.
        assert_eq!(ev.observe(t0 + MIN_COOLDOWN_MS - 1000, 23, ForegroundKind::CodeEditor, "Code.exe"), None);
        // 45m later: allowed again.
        assert_eq!(
            ev.observe(t0 + MIN_COOLDOWN_MS, 23, ForegroundKind::CodeEditor, "Code.exe"),
            Some(AmbientKind::LateNightCode)
        );
        // Browser at deep night does not trigger.
        ev.report_interaction(t0 + 2 * MIN_COOLDOWN_MS);
        assert_eq!(
            ev.observe(t0 + 2 * MIN_COOLDOWN_MS + 1, 23, ForegroundKind::Browser, "chrome.exe"),
            None
        );
    }

    #[test]
    fn quiet_hours_suppress_everything() {
        let mut ev = AmbientEvaluator::new(true, 0);
        for hour in QUIET_START_HOUR..QUIET_END_HOUR {
            assert_eq!(ev.observe(10_000_000, hour, ForegroundKind::CodeEditor, "Code.exe"), None);
        }
        assert!(is_quiet_hour(2));
        assert!(is_quiet_hour(6));
        assert!(!is_quiet_hour(7));
        assert!(is_deep_night(1));
        assert!(is_deep_night(23));
        assert!(!is_deep_night(22));
    }

    #[test]
    fn welcome_back_after_45_minutes_idle_once_until_interaction() {
        let start = 1_000_000;
        let mut ev = AmbientEvaluator::new(true, start);
        assert_eq!(ev.observe(start + 44 * 60 * 1000, 15, ForegroundKind::Browser, "chrome.exe"), None);
        assert_eq!(
            ev.observe(start + 45 * 60 * 1000, 15, ForegroundKind::Browser, "chrome.exe"),
            Some(AmbientKind::WelcomeBack)
        );
        // Even after cooldown, do not repeat without user interaction.
        assert_eq!(
            ev.observe(start + 45 * 60 * 1000 + MIN_COOLDOWN_MS + 1, 15, ForegroundKind::Browser, "chrome.exe"),
            None
        );
        ev.report_interaction(start + 100 * 60 * 1000);
        assert_eq!(
            ev.observe(start + 146 * 60 * 1000, 15, ForegroundKind::Browser, "chrome.exe"),
            Some(AmbientKind::WelcomeBack)
        );
    }

    #[test]
    fn own_app_foreground_never_triggers() {
        let mut ev = AmbientEvaluator::new(true, 0);
        assert_eq!(
            ev.observe(60 * 60 * 1000, 23, ForegroundKind::OurApp, "yukino-v2.exe"),
            None
        );
    }
}
