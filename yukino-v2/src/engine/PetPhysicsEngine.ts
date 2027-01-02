import { IDENTITY_PHYSICS, type PhysicsTransform } from './IPetRenderer'

export interface PhysicsOptions {
  reducedMotion?: boolean
}

const MAX_TILT_DEG = 14
const EDGE_TILT_DEG = 6
const LANDING_MS = 260
const BREATH_PERIOD_MS = 3800
const BREATH_AMPLITUDE = 0.012
// Second-order spring-damper for drag tilt (slightly under-damped for life).
const SPRING_K = 140
const SPRING_C = 13
const FIXED_STEP = 1 / 120
const MAX_DT = 0.05
// Drag velocity (logical px/s) -> degrees. Dragging right makes the body lag
// behind (negative CSS rotation); 450px/s reaches the 14° clamp.
const VELOCITY_TO_DEG = 0.036

interface LandingKey {
  t: number
  v: number
}

// 1.0 -> 0.93 -> 1.02 -> 1.0 over 260ms (restrained, not rubbery).
const LANDING_KEYS: LandingKey[] = [
  { t: 0, v: 1.0 },
  { t: 0.22, v: 0.93 },
  { t: 0.62, v: 1.02 },
  { t: 1.0, v: 1.0 },
]

function easeInOutCubic(x: number): number {
  const c = Math.min(1, Math.max(0, x))
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2
}

/** Landing scaleY curve, 1.0 outside the 260ms window. */
export function landingScaleAt(elapsedMs: number): number {
  if (elapsedMs <= 0 || elapsedMs >= LANDING_MS) return 1.0
  const p = elapsedMs / LANDING_MS
  for (let i = 0; i < LANDING_KEYS.length - 1; i++) {
    const a = LANDING_KEYS[i]
    const b = LANDING_KEYS[i + 1]
    if (p >= a.t && p <= b.t) {
      const local = (p - a.t) / (b.t - a.t)
      return a.v + (b.v - a.v) * easeInOutCubic(local)
    }
  }
  return 1.0
}

/** Idle breathing curve: 1.000..1.012 over a 3.8s period. */
export function breathScaleAt(nowMs: number, reduced = false): number {
  const amp = BREATH_AMPLITUDE * (reduced ? 0.25 : 1)
  const phase = (nowMs % BREATH_PERIOD_MS) / BREATH_PERIOD_MS
  return 1 + (amp / 2) * (1 - Math.cos(2 * Math.PI * phase))
}

export function clampTilt(angle: number): number {
  return Math.max(-MAX_TILT_DEG, Math.min(MAX_TILT_DEG, angle))
}

export function velocityToTilt(vx: number): number {
  if (!Number.isFinite(vx) || vx === 0) return 0
  const tilt = clampTilt(-vx * VELOCITY_TO_DEG)
  return tilt === 0 ? 0 : tilt
}

export class PetPhysicsEngine {
  private reducedMotion: boolean
  private angle = 0
  private angularVelocity = 0
  private dragTarget = 0
  private dragging = false
  private edgeTarget = 0
  private landingStartMs: number | null = null
  private accumulator = 0
  private timeMs = 0
  private flipX = false
  private offsetX = 0
  private offsetY = 0
  private paused = false

  constructor(options: PhysicsOptions = {}) {
    this.reducedMotion = Boolean(options.reducedMotion)
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced
    if (reduced) {
      this.dragTarget = 0
      this.edgeTarget = 0
    }
  }

  isReducedMotion(): boolean {
    return this.reducedMotion
  }

  setPaused(paused: boolean): void {
    this.paused = paused
  }

  setDragging(dragging: boolean): void {
    this.dragging = dragging
    if (!dragging) this.dragTarget = 0
  }

  isDragging(): boolean {
    return this.dragging
  }

  /** Feed horizontal/vertical drag velocity in logical px/s. */
  setDragVelocity(vx: number, vy = 0): void {
    const limit = this.reducedMotion ? 2.5 : MAX_TILT_DEG
    const raw = velocityToTilt(vx)
    this.dragTarget = Math.max(-limit, Math.min(limit, raw))
    // Tiny vertical sway gives weight without moving the window.
    this.offsetY = this.reducedMotion ? 0 : Math.max(-4, Math.min(4, -vy * 0.006))
  }

  /** Edge dock peek tilt: +6° from the left edge, -6° from the right. */
  setEdgeDock(edge: '' | 'left' | 'right'): void {
    if (this.reducedMotion) {
      this.edgeTarget = 0
      return
    }
    this.edgeTarget = edge === 'left' ? EDGE_TILT_DEG : edge === 'right' ? -EDGE_TILT_DEG : 0
  }

  setFlipX(flip: boolean): void {
    this.flipX = flip
  }

  triggerLanding(nowMs: number): void {
    this.landingStartMs = nowMs
    this.dragging = false
    this.dragTarget = 0
    this.offsetY = 0
  }

  /** Advance simulation. `dtMs` is clamped and sub-stepped for stability. */
  tick(dtMs: number, nowMs?: number): PhysicsTransform {
    const now = nowMs ?? this.timeMs + Math.max(0, dtMs)
    if (this.paused) {
      return this.currentTransform(now)
    }
    const dt = Math.max(0, Math.min(MAX_DT, dtMs / 1000))
    this.timeMs += dtMs
    this.accumulator += dt
    const target = clampTilt(this.dragging ? this.dragTarget : this.edgeTarget)
    while (this.accumulator >= FIXED_STEP) {
      const h = FIXED_STEP
      const accel = -SPRING_K * (this.angle - target) - SPRING_C * this.angularVelocity
      this.angularVelocity += accel * h
      this.angle += this.angularVelocity * h
      this.accumulator -= h
    }
    this.angle = clampTilt(this.angle)
    // Keep stale vertical drag sway from lingering after release.
    if (!this.dragging) this.offsetY *= Math.exp(-dt * 14)
    return this.currentTransform(now)
  }

  private currentTransform(nowMs: number): PhysicsTransform {
    const landingElapsed = this.landingStartMs === null ? Infinity : nowMs - this.landingStartMs
    let scaleY = landingScaleAt(landingElapsed)
    if (this.reducedMotion) {
      // Halve squash/stretch amplitude in reduced-motion mode.
      scaleY = 1 + (scaleY - 1) * 0.4
    }
    const scaleX = 1 + (1 - scaleY) * 0.55
    const breathScale = breathScaleAt(this.timeMs, this.reducedMotion)
    const angle = this.reducedMotion ? clampTilt(this.angle * 0.3) : this.angle
    if (landingElapsed >= LANDING_MS && this.landingStartMs !== null) {
      this.landingStartMs = null
    }
    return {
      ...IDENTITY_PHYSICS,
      angle,
      scaleY,
      scaleX,
      breathScale,
      offsetX: this.offsetX,
      offsetY: this.reducedMotion ? 0 : this.offsetY,
      flipX: this.flipX,
    }
  }

  /** Force an immediate rest state (e.g. after dispose/model switch). */
  reset(): void {
    this.angle = 0
    this.angularVelocity = 0
    this.dragTarget = 0
    this.dragging = false
    this.edgeTarget = 0
    this.landingStartMs = null
    this.accumulator = 0
    this.offsetX = 0
    this.offsetY = 0
    this.timeMs = 0
  }

  getAngle(): number {
    return this.angle
  }

  getTimeMs(): number {
    return this.timeMs
  }

  getDebugState(): Record<string, number | boolean | null> {
    return {
      angle: this.angle,
      angularVelocity: this.angularVelocity,
      dragTarget: this.dragTarget,
      edgeTarget: this.edgeTarget,
      dragging: this.dragging,
      reducedMotion: this.reducedMotion,
      paused: this.paused,
      landingStartMs: this.landingStartMs,
    }
  }
}
