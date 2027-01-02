//! Pure priority/cooldown state machine for pet actions.
//!
//! The TypeScript `PetStateMachine` mirrors these rules; keeping it in Rust
//! makes the priority contract testable with `cargo test` and prevents UI
//! glitches from stacking low-priority ambient actions over real interactions.
use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum PetAction {
    Idle,
    Greet,
    HeadPat,
    Surprise,
    Annoyed,
    DragLeft,
    DragRight,
    Land,
    Observe,
    Happy,
    Sleepy,
    Think,
    Done,
    Stopped,
    Failed,
    WalkLeft,
    WalkRight,
    Wake,
    Mutter,
    ReadBook,
    TeaBreak,
    FocusDone,
    Sigh,
    HairTuck,
    LookAway,
    TurnPage,
    Pondering,
    Dozing,
}

impl PetAction {
    /// Higher value preempts lower value. Ties refresh the current action only
    /// when `allows_refresh` is true.
    pub fn priority(self) -> u8 {
        use PetAction::*;
        match self {
            DragLeft | DragRight => 100,
            Surprise => 90,
            Annoyed => 85,
            Land => 80,
            FocusDone => 75,
            HeadPat => 70,
            Greet | Wake | Happy | Done | Stopped | Failed => 60,
            Think => 55,
            WalkLeft | WalkRight => 50,
            Observe => 40,
            ReadBook | TeaBreak | TurnPage | Pondering | Dozing | HairTuck | LookAway | Sigh | Mutter | Sleepy => 30,
            Idle => 0,
        }
    }

    pub fn is_drag(self) -> bool {
        matches!(self, PetAction::DragLeft | PetAction::DragRight)
    }

    pub fn is_ambient(self) -> bool {
        use PetAction::*;
        matches!(self, Idle | Observe | Sigh | ReadBook | TeaBreak | HairTuck | LookAway | TurnPage | Pondering | Dozing | Mutter | Sleepy)
    }

    pub fn allows_refresh(self) -> bool {
        use PetAction::*;
        matches!(self, Surprise | Annoyed | HeadPat | Greet | Happy | Observe | Land | Think)
    }

    /// Cooldown after this action finishes (only Annoyed has a hard cooldown).
    pub fn cooldown(self) -> Duration {
        match self {
            PetAction::Annoyed => Duration::from_millis(8_000),
            PetAction::Surprise => Duration::from_millis(1_200),
            _ => Duration::ZERO,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DenyReason {
    Dragging,
    HigherPriority(PetAction),
    Cooldown,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Transition {
    pub accepted: bool,
    pub previous: PetAction,
    pub current: PetAction,
    pub interrupted: Option<PetAction>,
    pub reason: Option<DenyReason>,
}

#[derive(Clone, Debug)]
struct Active {
    action: PetAction,
    started_ms: u64,
    duration_ms: Option<u64>,
}

/// Deterministic clock injected as milliseconds so tests need no sleeps.
pub struct PetStateMachine {
    active: Active,
    cooldowns: Vec<(PetAction, u64)>,
    focus_active: bool,
}

impl Default for PetStateMachine {
    fn default() -> Self {
        Self::new()
    }
}

impl PetStateMachine {
    pub fn new() -> Self {
        Self {
            active: Active { action: PetAction::Idle, started_ms: 0, duration_ms: None },
            cooldowns: Vec::new(),
            focus_active: false,
        }
    }

    pub fn current(&self) -> PetAction {
        self.active.action
    }

    pub fn is_busy(&self, now_ms: u64) -> bool {
        self.active.action != PetAction::Idle && !self.is_expired(now_ms)
    }

    pub fn is_expired(&self, now_ms: u64) -> bool {
        match self.active.duration_ms {
            Some(d) => now_ms.saturating_sub(self.active.started_ms) >= d,
            None => false,
        }
    }

    pub fn set_focus_active(&mut self, active: bool) {
        if !active
            && self.focus_active
            && matches!(
                self.active.action,
                PetAction::ReadBook | PetAction::TurnPage | PetAction::FocusDone
            )
        {
            self.active = Active { action: PetAction::Idle, started_ms: self.active.started_ms, duration_ms: None };
        }
        self.focus_active = active;
    }

    fn cooldown_remaining(&self, action: PetAction, now_ms: u64) -> bool {
        self.cooldowns
            .iter()
            .any(|(a, until)| *a == action && now_ms < *until)
    }

    /// Try to start an action. `duration_ms = None` means it holds until replaced.
    pub fn request(&mut self, action: PetAction, duration_ms: Option<u64>, now_ms: u64) -> Transition {
        let previous = self.active.action;

        // Expired temporary actions fall back to Idle (unless focus wants ReadBook).
        if self.is_expired(now_ms) && previous != PetAction::Idle {
            let fallback = if self.focus_active { PetAction::ReadBook } else { PetAction::Idle };
            self.active = Active {
                action: fallback,
                started_ms: now_ms,
                duration_ms: if self.focus_active { None } else { None },
            };
        }

        let current = self.active.action;

        // Dragging is exclusive: only switching drag direction, releasing (Land),
        // or stopping (Idle) may change state. Land/Idle bypass priority checks
        // because drag has the highest priority.
        if current.is_drag() {
            if action == PetAction::Land || action == PetAction::Idle {
                let cd = current.cooldown();
                if !cd.is_zero() {
                    self.cooldowns.retain(|(a, _)| *a != current);
                    self.cooldowns.push((current, now_ms + cd.as_millis() as u64));
                }
                self.start(action, duration_ms, now_ms);
                return Transition {
                    accepted: true,
                    previous,
                    current: action,
                    interrupted: Some(current),
                    reason: None,
                };
            }
            if !action.is_drag() {
                return Transition {
                    accepted: false,
                    previous,
                    current,
                    interrupted: None,
                    reason: Some(DenyReason::Dragging),
                };
            }
        }

        // A running temporary action with higher priority cannot be preempted.
        if !self.is_expired(now_ms) && current != PetAction::Idle && current.priority() > action.priority() {
            return Transition {
                accepted: false,
                previous,
                current,
                interrupted: None,
                reason: Some(DenyReason::HigherPriority(current)),
            };
        }

        // Equal priority: allow refresh for repeatable interactions; otherwise deny.
        if current == action && current != PetAction::Idle {
            if action.allows_refresh() {
                self.start(action, duration_ms, now_ms);
                return Transition { accepted: true, previous, current: action, interrupted: None, reason: None };
            }
            return Transition {
                accepted: false,
                previous,
                current,
                interrupted: None,
                reason: Some(DenyReason::HigherPriority(current)),
            };
        }

        if self.cooldown_remaining(action, now_ms) {
            return Transition {
                accepted: false,
                previous,
                current,
                interrupted: None,
                reason: Some(DenyReason::Cooldown),
            };
        }

        // Ambient actions should not interrupt a focus session's reading or any
        // non-ambient activity; focus completion is allowed (priority 75).
        if self.focus_active && action.is_ambient() && action != PetAction::ReadBook {
            return Transition {
                accepted: false,
                previous,
                current,
                interrupted: None,
                reason: Some(DenyReason::HigherPriority(current)),
            };
        }

        let interrupted = if current != PetAction::Idle && current != action {
            Some(current)
        } else {
            None
        };
        // Starting a new action closes the cooldown window of the action that
        // just ended (e.g. Annoyed starts its 8s cooldown when it begins, so
        // repeated pokes during it are rejected).
        if let Some(prev) = interrupted {
            let cd = prev.cooldown();
            if !cd.is_zero() {
                self.cooldowns.retain(|(a, _)| *a != prev);
                self.cooldowns.push((prev, now_ms + cd.as_millis() as u64));
            }
        }
        self.start(action, duration_ms, now_ms);
        Transition { accepted: true, previous, current: action, interrupted, reason: None }
    }

    fn start(&mut self, action: PetAction, duration_ms: Option<u64>, now_ms: u64) {
        self.active = Active { action, started_ms: now_ms, duration_ms };
        // Annoyed opens an 8s cooldown when it starts. Refreshing an already
        // running Annoyed must not extend that window.
        if action == PetAction::Annoyed {
            let until = now_ms + PetAction::Annoyed.cooldown().as_millis() as u64;
            let already_cooling = self
                .cooldowns
                .iter()
                .any(|(a, existing)| *a == PetAction::Annoyed && now_ms < *existing);
            if !already_cooling {
                self.cooldowns.retain(|(a, _)| *a != PetAction::Annoyed);
                self.cooldowns.push((PetAction::Annoyed, until));
            }
        }
        if action == PetAction::Surprise {
            let until = now_ms + PetAction::Surprise.cooldown().as_millis() as u64;
            let already_cooling = self
                .cooldowns
                .iter()
                .any(|(a, existing)| *a == PetAction::Surprise && now_ms < *existing);
            if !already_cooling {
                self.cooldowns.retain(|(a, _)| *a != PetAction::Surprise);
                self.cooldowns.push((PetAction::Surprise, until));
            }
        }
    }

    /// Advance the clock; returns the action that should be active now (Idle
    /// when a temporary action finished). Focus sessions fall back to ReadBook.
    pub fn tick(&mut self, now_ms: u64) -> PetAction {
        if self.is_expired(now_ms) {
            if self.focus_active {
                // Temporary actions (HeadPat, TurnPage, FocusDone, ...) fall
                // back to the reading baseline while a focus session is active.
                if self.active.action != PetAction::ReadBook {
                    self.active = Active { action: PetAction::ReadBook, started_ms: now_ms, duration_ms: None };
                }
            } else if self.active.action != PetAction::Idle {
                self.active = Active { action: PetAction::Idle, started_ms: now_ms, duration_ms: None };
            }
        }
        self.active.action
    }

    pub fn force(&mut self, action: PetAction, duration_ms: Option<u64>, now_ms: u64) {
        self.start(action, duration_ms, now_ms);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn higher_priority_interrupts_lower_priority() {
        let mut sm = PetStateMachine::new();
        assert!(sm.request(PetAction::Greet, Some(2000), 1000).accepted);
        let t = sm.request(PetAction::Surprise, Some(1200), 1300);
        assert!(t.accepted);
        assert_eq!(t.interrupted, Some(PetAction::Greet));
        assert_eq!(sm.current(), PetAction::Surprise);
    }

    #[test]
    fn lower_priority_is_denied_while_higher_is_active() {
        let mut sm = PetStateMachine::new();
        sm.request(PetAction::Surprise, Some(1500), 1000);
        let t = sm.request(PetAction::Observe, None, 1200);
        assert!(!t.accepted);
        assert_eq!(t.reason, Some(DenyReason::HigherPriority(PetAction::Surprise)));
        assert_eq!(sm.current(), PetAction::Surprise);
        // Once expired, lower priority is accepted.
        let t = sm.request(PetAction::Observe, None, 2600);
        assert!(t.accepted);
        assert_eq!(sm.current(), PetAction::Observe);
    }

    #[test]
    fn drag_preempts_everything_and_blocks_interruptions() {
        let mut sm = PetStateMachine::new();
        sm.request(PetAction::Surprise, Some(1200), 0);
        let t = sm.request(PetAction::DragLeft, None, 100);
        assert!(t.accepted);
        assert_eq!(t.interrupted, Some(PetAction::Surprise));
        let blocked = sm.request(PetAction::Annoyed, Some(1000), 200);
        assert!(!blocked.accepted);
        assert_eq!(blocked.reason, Some(DenyReason::Dragging));
        // Switching drag direction is allowed.
        assert!(sm.request(PetAction::DragRight, None, 250).accepted);
        // Land interrupts drag.
        let land = sm.request(PetAction::Land, Some(600), 300);
        assert!(land.accepted);
        assert_eq!(land.interrupted, Some(PetAction::DragRight));
        assert_eq!(sm.current(), PetAction::Land);
    }

    #[test]
    fn annoyed_has_eight_second_cooldown_and_can_refresh_itself() {
        let mut sm = PetStateMachine::new();
        assert!(sm.request(PetAction::Annoyed, Some(1800), 10_000).accepted);
        // Re-trigger while running refreshes (allowed) without breaking cooldown.
        assert!(sm.request(PetAction::Annoyed, Some(1800), 11_000).accepted);
        // After it expires and something else runs, cooldown still rejects.
        sm.tick(13_000);
        assert_eq!(sm.current(), PetAction::Idle);
        assert!(sm.request(PetAction::Greet, Some(1000), 13_100).accepted);
        let t = sm.request(PetAction::Annoyed, Some(1800), 13_200);
        assert!(!t.accepted);
        assert_eq!(t.reason, Some(DenyReason::Cooldown));
        // At t = 10_000 + 8_000 cooldown ends.
        let t = sm.request(PetAction::Annoyed, Some(1800), 18_000);
        assert!(t.accepted);
    }

    #[test]
    fn headpat_interrupts_reading_but_ambient_does_not_interrupt_think() {
        let mut sm = PetStateMachine::new();
        sm.request(PetAction::ReadBook, None, 0);
        assert!(sm.request(PetAction::HeadPat, Some(2600), 100).accepted);
        assert_eq!(sm.current(), PetAction::HeadPat);
        sm.request(PetAction::Think, None, 3000);
        assert_eq!(sm.current(), PetAction::Think);
        let t = sm.request(PetAction::Sigh, Some(2400), 3100);
        assert!(!t.accepted);
        assert_eq!(t.reason, Some(DenyReason::HigherPriority(PetAction::Think)));
    }

    #[test]
    fn focus_mode_keeps_reading_and_denies_ambient_actions() {
        let mut sm = PetStateMachine::new();
        sm.set_focus_active(true);
        sm.request(PetAction::ReadBook, None, 0);
        let t = sm.request(PetAction::TeaBreak, Some(5000), 1000);
        assert!(!t.accepted);
        // Turn page is allowed in focus (ambient but ReadBook is baseline).
        // Note: focus mode blocks ambient actions other than ReadBook; the UI
        // uses force() for TurnPage in focus.
        sm.force(PetAction::TurnPage, Some(3200), 2000);
        assert_eq!(sm.current(), PetAction::TurnPage);
        // On expiry, focus returns to ReadBook rather than Idle.
        assert_eq!(sm.tick(5300), PetAction::ReadBook);
        // Focus completion is high priority and returns to reading afterwards.
        let t = sm.request(PetAction::FocusDone, Some(2400), 6000);
        assert!(t.accepted);
        assert_eq!(sm.tick(9000), PetAction::ReadBook);
        sm.set_focus_active(false);
        assert_eq!(sm.tick(10_000), PetAction::Idle);
    }

    #[test]
    fn expired_actions_fall_back_to_idle() {
        let mut sm = PetStateMachine::new();
        sm.request(PetAction::Happy, Some(2400), 100);
        assert_eq!(sm.tick(2499), PetAction::Happy);
        assert_eq!(sm.tick(2500), PetAction::Idle);
    }

    #[test]
    fn repeated_greet_does_not_stack_without_refresh() {
        let mut sm = PetStateMachine::new();
        assert!(sm.request(PetAction::Greet, Some(2000), 0).accepted);
        let t = sm.request(PetAction::Greet, Some(2000), 100);
        // Greet allows refresh; it restarts the timeline instead of stacking.
        assert!(t.accepted);
        assert_eq!(sm.current(), PetAction::Greet);
        assert_eq!(sm.tick(2099), PetAction::Greet);
        assert_eq!(sm.tick(2100), PetAction::Idle);
    }

    #[test]
    fn idle_always_accepts_and_can_force_anything() {
        let mut sm = PetStateMachine::new();
        assert!(sm.request(PetAction::Idle, None, 0).accepted);
        sm.force(PetAction::DragRight, None, 10);
        assert_eq!(sm.current(), PetAction::DragRight);
        sm.force(PetAction::Land, Some(600), 20);
        assert_eq!(sm.current(), PetAction::Land);
    }
}
