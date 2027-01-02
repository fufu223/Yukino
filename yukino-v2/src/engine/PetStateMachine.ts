import type { PetAction } from '../lib/types'

export type DenyReason =
  | { type: 'dragging' }
  | { type: 'higher-priority'; action: PetAction }
  | { type: 'cooldown' }

export interface Transition {
  accepted: boolean
  previous: PetAction
  current: PetAction
  interrupted: PetAction | null
  reason: DenyReason | null
}

const PRIORITY: Record<PetAction, number> = {
  DragLeft: 100,
  DragRight: 100,
  Surprise: 90,
  Annoyed: 85,
  Land: 80,
  FocusDone: 75,
  HeadPat: 70,
  Greet: 60,
  Wake: 60,
  Happy: 60,
  Done: 60,
  Stopped: 60,
  Failed: 60,
  Think: 55,
  WalkLeft: 50,
  WalkRight: 50,
  Observe: 40,
  ReadBook: 30,
  TeaBreak: 30,
  TurnPage: 30,
  Pondering: 30,
  Dozing: 30,
  HairTuck: 30,
  LookAway: 30,
  Sigh: 30,
  Mutter: 30,
  Sleepy: 30,
  Idle: 0,
}

const REFRESHABLE = new Set<PetAction>(['Surprise', 'Annoyed', 'HeadPat', 'Greet', 'Happy', 'Observe', 'Land', 'Think'])
const AMBIENT = new Set<PetAction>([
  'Idle',
  'Observe',
  'Sigh',
  'ReadBook',
  'TeaBreak',
  'HairTuck',
  'LookAway',
  'TurnPage',
  'Pondering',
  'Dozing',
  'Mutter',
  'Sleepy',
])
const COOLDOWN_MS: Partial<Record<PetAction, number>> = {
  Annoyed: 8000,
  Surprise: 1200,
}

export function actionPriority(action: PetAction): number {
  return PRIORITY[action] ?? 0
}

export function isDragAction(action: PetAction): boolean {
  return action === 'DragLeft' || action === 'DragRight'
}

export function isAmbientAction(action: PetAction): boolean {
  return AMBIENT.has(action)
}

/** Mirror of `src-tauri/src/domain/state_machine.rs`. Time is in ms. */
export class PetStateMachine {
  private currentAction: PetAction = 'Idle'
  private startedAt = 0
  private durationMs: number | null = null
  private cooldowns = new Map<PetAction, number>()
  private focusActive = false

  get current(): PetAction {
    return this.currentAction
  }

  isExpired(now: number): boolean {
    return this.durationMs !== null && now - this.startedAt >= this.durationMs
  }

  isBusy(now: number): boolean {
    return this.currentAction !== 'Idle' && !this.isExpired(now)
  }

  remainingMs(now: number): number {
    if (this.durationMs === null) return Infinity
    return Math.max(0, this.durationMs - (now - this.startedAt))
  }

  setFocusActive(active: boolean): void {
    if (
      !active &&
      this.focusActive &&
      (this.currentAction === 'ReadBook' || this.currentAction === 'TurnPage' || this.currentAction === 'FocusDone')
    ) {
      this.currentAction = 'Idle'
      this.durationMs = null
    }
    this.focusActive = active
  }

  private start(action: PetAction, durationMs: number | undefined, now: number): void {
    this.currentAction = action
    this.startedAt = now
    this.durationMs = durationMs !== undefined && Number.isFinite(durationMs) ? Math.max(0, durationMs) : null
    const cd = COOLDOWN_MS[action]
    if (cd) {
      const existing = this.cooldowns.get(action)
      if (existing === undefined || now >= existing) {
        this.cooldowns.set(action, now + cd)
      }
    }
  }

  private cooldownRemaining(action: PetAction, now: number): boolean {
    const until = this.cooldowns.get(action)
    return until !== undefined && now < until
  }

  request(action: PetAction, durationMs: number | undefined, now: number): Transition {
    const previous = this.currentAction
    if (this.isExpired(now) && previous !== 'Idle') {
      this.currentAction = this.focusActive ? 'ReadBook' : 'Idle'
      this.startedAt = now
      this.durationMs = null
    }
    let current = this.currentAction

    if (isDragAction(current)) {
      if (action === 'Land' || action === 'Idle') {
        const cd = COOLDOWN_MS[current]
        if (cd) {
          const existing = this.cooldowns.get(current)
          if (existing === undefined || now >= existing) this.cooldowns.set(current, now + cd)
        }
        this.start(action, durationMs, now)
        return { accepted: true, previous, current: action, interrupted: current, reason: null }
      }
      if (!isDragAction(action)) {
        return { accepted: false, previous, current, interrupted: null, reason: { type: 'dragging' } }
      }
    }

    if (!this.isExpired(now) && current !== 'Idle' && actionPriority(current) > actionPriority(action)) {
      return {
        accepted: false,
        previous,
        current,
        interrupted: null,
        reason: { type: 'higher-priority', action: current },
      }
    }

    if (current === action && current !== 'Idle') {
      if (REFRESHABLE.has(action)) {
        this.start(action, durationMs, now)
        return { accepted: true, previous, current: action, interrupted: null, reason: null }
      }
      return {
        accepted: false,
        previous,
        current,
        interrupted: null,
        reason: { type: 'higher-priority', action: current },
      }
    }

    if (this.cooldownRemaining(action, now)) {
      return { accepted: false, previous, current, interrupted: null, reason: { type: 'cooldown' } }
    }

    if (this.focusActive && isAmbientAction(action) && action !== 'ReadBook') {
      return {
        accepted: false,
        previous,
        current,
        interrupted: null,
        reason: { type: 'higher-priority', action: current },
      }
    }

    const interrupted = current !== 'Idle' && current !== action ? current : null
    if (interrupted) {
      const cd = COOLDOWN_MS[interrupted]
      if (cd) {
        const existing = this.cooldowns.get(interrupted)
        if (existing === undefined || now >= existing) this.cooldowns.set(interrupted, now + cd)
      }
    }
    this.start(action, durationMs, now)
    current = action
    return { accepted: true, previous, current, interrupted, reason: null }
  }

  tick(now: number): PetAction {
    if (this.isExpired(now)) {
      if (this.focusActive) {
        if (this.currentAction !== 'ReadBook') this.start('ReadBook', undefined, now)
      } else if (this.currentAction !== 'Idle') {
        this.start('Idle', undefined, now)
      }
    }
    return this.currentAction
  }

  force(action: PetAction, durationMs: number | undefined, now: number): void {
    this.start(action, durationMs, now)
  }

  /** Clear cooldowns (used by tests and a full reset). */
  reset(now = 0): void {
    this.currentAction = 'Idle'
    this.startedAt = now
    this.durationMs = null
    this.cooldowns.clear()
    this.focusActive = false
  }
}
