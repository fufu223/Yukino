//! Pure focus-session timer logic. The Tauri layer ticks this once per second,
//! emits `focus-state`, and records a `FocusCompleted` relationship event when
//! `take_completion` returns true.

pub const MIN_MINUTES: u64 = 1;
pub const MAX_MINUTES: u64 = 240;
pub const PRESETS_MINUTES: [u64; 4] = [5, 15, 25, 45];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FocusTimer {
    active: bool,
    duration_ms: u64,
    started_ms: u64,
    ends_ms: u64,
    completed_emitted: bool,
}

impl Default for FocusTimer {
    fn default() -> Self {
        Self {
            active: false,
            duration_ms: 0,
            started_ms: 0,
            ends_ms: 0,
            completed_emitted: false,
        }
    }
}

impl FocusTimer {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn start_minutes(&mut self, minutes: u64, now_ms: u64) -> Result<u64, String> {
        let minutes = minutes.clamp(MIN_MINUTES, MAX_MINUTES);
        if minutes == 0 {
            return Err("focus duration must be positive".into());
        }
        self.duration_ms = minutes * 60_000;
        self.started_ms = now_ms;
        self.ends_ms = now_ms + self.duration_ms;
        self.active = true;
        self.completed_emitted = false;
        Ok(self.duration_ms)
    }

    pub fn cancel(&mut self) {
        self.active = false;
        self.completed_emitted = false;
    }

    pub fn is_active(&self) -> bool {
        self.active
    }

    pub fn duration_ms(&self) -> u64 {
        self.duration_ms
    }

    pub fn started_ms(&self) -> u64 {
        self.started_ms
    }

    pub fn ends_ms(&self) -> u64 {
        self.ends_ms
    }

    pub fn remaining_ms(&self, now_ms: u64) -> u64 {
        if !self.active {
            return 0;
        }
        self.ends_ms.saturating_sub(now_ms)
    }

    pub fn progress(&self, now_ms: u64) -> f64 {
        if !self.active || self.duration_ms == 0 {
            return 0.0;
        }
        let elapsed = now_ms.saturating_sub(self.started_ms).min(self.duration_ms);
        elapsed as f64 / self.duration_ms as f64
    }

    pub fn is_complete(&self, now_ms: u64) -> bool {
        self.active && now_ms >= self.ends_ms
    }

    /// Returns true exactly once when the timer reaches zero.
    pub fn take_completion(&mut self, now_ms: u64) -> bool {
        if self.is_complete(now_ms) && !self.completed_emitted {
            self.completed_emitted = true;
            true
        } else {
            false
        }
    }

    /// After completion notification has been emitted, reset to idle.
    pub fn finish(&mut self) {
        self.active = false;
        self.completed_emitted = false;
        self.duration_ms = 0;
        self.started_ms = 0;
        self.ends_ms = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn start_and_countdown() {
        let mut t = FocusTimer::new();
        assert_eq!(t.start_minutes(25, 1_000).unwrap(), 1_500_000);
        assert!(t.is_active());
        assert_eq!(t.remaining_ms(1_000), 1_500_000);
        assert_eq!(t.remaining_ms(61_000), 1_440_000);
        assert!((t.progress(751_000) - 0.5).abs() < 1e-9);
        assert!(!t.is_complete(1_500_999));
        assert!(t.is_complete(1_501_000));
        assert_eq!(t.remaining_ms(2_000_000), 0);
    }

    #[test]
    fn completion_fires_exactly_once() {
        let mut t = FocusTimer::new();
        t.start_minutes(5, 0).unwrap();
        assert!(!t.take_completion(299_999));
        assert!(t.take_completion(300_000));
        assert!(!t.take_completion(300_100));
        assert!(!t.take_completion(400_000));
        t.finish();
        assert!(!t.is_active());
        assert_eq!(t.remaining_ms(500_000), 0);
    }

    #[test]
    fn cancel_stops_without_completion() {
        let mut t = FocusTimer::new();
        t.start_minutes(15, 100).unwrap();
        t.cancel();
        assert!(!t.is_active());
        assert!(!t.take_completion(10_000_000));
        assert_eq!(t.remaining_ms(1_000), 0);
    }

    #[test]
    fn custom_durations_are_clamped_to_safe_range() {
        let mut t = FocusTimer::new();
        assert_eq!(t.start_minutes(0, 0).unwrap(), 60_000);
        assert_eq!(t.start_minutes(9999, 0).unwrap(), 240 * 60_000);
        for preset in PRESETS_MINUTES {
            let ms = t.start_minutes(preset, 0).unwrap();
            assert_eq!(ms, preset * 60_000);
        }
    }
}
