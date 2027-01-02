import type { AnimationManifest, AnimationName, PetAction } from '../lib/types'

export interface ChoreoPose {
  animation: AnimationName
  frameIndex: number
  offsetX: number
  offsetY: number
  flipX: boolean
  /** Additional scale on top of physics (e.g. tiny emphasis). */
  extraScale: number
}

export type AnimationLookup = (name: AnimationName) => AnimationManifest | undefined

export interface PoseContext {
  action: PetAction
  elapsedMs: number
  durationMs?: number
  lookup: AnimationLookup
}

const IDLE_HOLD_MS = 3200
const READING_HOLD_MS = 3800
const RESTING_HOLD_MS = 3600
const THINKING_HOLD_MS = 3200

/** Choose the first animation present in the manifest (8-frame and 24-frame
 * atlases both declare their own frameCount/fps). */
function resolveAnim(lookup: AnimationLookup, preferred: AnimationName, fallback: AnimationName = 'idle'): { name: AnimationName; anim: AnimationManifest | undefined } {
  const primary = lookup(preferred)
  if (primary) return { name: preferred, anim: primary }
  const fb = lookup(fallback)
  if (fb) return { name: fallback, anim: fb }
  const idle = lookup('idle')
  return { name: 'idle', anim: idle }
}

function loopFrame(anim: AnimationManifest, elapsedMs: number): number {
  const n = Math.max(1, anim.frameCount)
  const fps = anim.fps > 0 ? anim.fps : 8
  const raw = Math.floor((Math.max(0, elapsedMs) * fps) / 1000 + 1e-6)
  return ((raw % n) + n) % n
}

function cycleHoldFrame(anim: AnimationManifest, elapsedMs: number, holdMs: number): number {
  const n = Math.max(1, anim.frameCount)
  const fps = anim.fps > 0 ? anim.fps : 8
  const activeMs = (n * 1000) / fps
  const cycle = activeMs + Math.max(0, holdMs)
  const pos = Math.max(0, elapsedMs) % cycle
  if (pos >= activeMs) return 0
  return Math.min(n - 1, Math.floor((pos * fps) / 1000 + 1e-6))
}

/** Spread all frames over a finite action duration; loop when duration is infinite. */
function onceOrLoopFrame(anim: AnimationManifest, elapsedMs: number, durationMs?: number): number {
  const n = Math.max(1, anim.frameCount)
  if (durationMs !== undefined && Number.isFinite(durationMs) && durationMs > 0) {
    const scaled = Math.min(0.9999, Math.max(0, elapsedMs / durationMs))
    return Math.min(n - 1, Math.floor(scaled * n))
  }
  return loopFrame(anim, elapsedMs)
}

function basePose(animation: AnimationName, frameIndex: number, patch: Partial<ChoreoPose> = {}): ChoreoPose {
  return {
    animation,
    frameIndex,
    offsetX: 0,
    offsetY: 0,
    flipX: false,
    extraScale: 1,
    ...patch,
  }
}

function idlePose(ctx: PoseContext, holdMs = IDLE_HOLD_MS): ChoreoPose {
  const { name, anim } = resolveAnim(ctx.lookup, 'idle')
  if (!anim) return basePose('idle', 0)
  return basePose(name, cycleHoldFrame(anim, ctx.elapsedMs, holdMs))
}

/**
 * Full choreography covering every legacy action plus the seven actions that
 * previously fell back to Idle (Surprise / Annoyed / Land / Observe /
 * HairTuck / LookAway / Stopped). Frame timing always comes from the manifest
 * so 8-frame and 24fps atlases work without code changes.
 */
export function poseAt(ctx: PoseContext): ChoreoPose {
  const t = Math.max(0, ctx.elapsedMs)
  const dur = ctx.durationMs
  const { action, lookup } = ctx

  switch (action) {
    case 'WalkLeft':
    case 'WalkRight': {
      const { name, anim } = resolveAnim(lookup, 'walk', 'idle')
      if (!anim) return basePose(name, 0, { flipX: action === 'WalkLeft' })
      return basePose(name, loopFrame(anim, t), { flipX: action === 'WalkLeft' })
    }
    case 'DragLeft':
    case 'DragRight': {
      const pose = idlePose(ctx, 3200)
      return { ...pose, flipX: action === 'DragLeft' }
    }
    case 'Greet':
    case 'Wake': {
      const { name, anim } = resolveAnim(lookup, 'greet', 'happy')
      if (!anim) return idlePose(ctx)
      return basePose(name, onceOrLoopFrame(anim, t, dur))
    }
    case 'HeadPat': {
      const { name, anim } = resolveAnim(lookup, 'headpat', 'happy')
      if (!anim) return idlePose(ctx)
      return basePose(name, onceOrLoopFrame(anim, t, dur))
    }
    case 'Happy':
    case 'Done': {
      const { name, anim } = resolveAnim(lookup, 'happy', 'greet')
      if (!anim) return idlePose(ctx)
      return basePose(name, onceOrLoopFrame(anim, t, dur))
    }
    case 'ReadBook':
    case 'TurnPage': {
      const { name, anim } = resolveAnim(lookup, 'reading', 'idle')
      if (!anim) return idlePose(ctx)
      return basePose(name, cycleHoldFrame(anim, t, READING_HOLD_MS))
    }
    case 'TeaBreak':
    case 'Sleepy': {
      const { name, anim } = resolveAnim(lookup, 'resting', 'idle')
      if (!anim) return idlePose(ctx)
      return basePose(name, cycleHoldFrame(anim, t, RESTING_HOLD_MS))
    }
    case 'Dozing': {
      // Rests for 2.45s, then drifts back to idle (legacy timing).
      if (t < 2450) {
        const { name, anim } = resolveAnim(lookup, 'resting', 'idle')
        if (anim) return basePose(name, cycleHoldFrame(anim, t, RESTING_HOLD_MS))
      }
      return idlePose(ctx)
    }
    case 'FocusDone': {
      if (t < 900) {
        const { name, anim } = resolveAnim(lookup, 'reading', 'idle')
        if (anim) return basePose(name, cycleHoldFrame(anim, t, READING_HOLD_MS))
      }
      const { name, anim } = resolveAnim(lookup, 'greet', 'happy')
      if (!anim) return idlePose(ctx)
      return basePose(name, onceOrLoopFrame(anim, t - 900, dur !== undefined && Number.isFinite(dur) ? Math.max(1, dur - 900) : dur))
    }
    case 'Think':
    case 'Failed':
    case 'Mutter':
    case 'Sigh': {
      const { name, anim } = resolveAnim(lookup, 'thinking', 'idle')
      if (!anim) return idlePose(ctx)
      return basePose(name, cycleHoldFrame(anim, t, THINKING_HOLD_MS))
    }
    case 'Pondering': {
      if (t < 1750) {
        const { name, anim } = resolveAnim(lookup, 'thinking', 'idle')
        if (anim) return basePose(name, cycleHoldFrame(anim, t, THINKING_HOLD_MS))
      }
      return idlePose(ctx)
    }
    case 'Surprise': {
      // Real jump: 10px up and back down over 300ms, animated greeting pose.
      const { name, anim } = resolveAnim(lookup, 'greet', 'happy')
      const jump = t < 300 ? -10 * Math.sin(Math.PI * (t / 300)) : 0
      if (!anim) return { ...idlePose(ctx), offsetY: jump }
      const window = 520
      const frame = Math.min(anim.frameCount - 1, Math.floor(Math.min(0.9999, t / window) * anim.frameCount))
      const settle = t > 300 && t < 520 ? 1.5 * Math.sin((Math.PI * (t - 300)) / 220) : 0
      return basePose(name, frame, { offsetY: jump + settle })
    }
    case 'Annoyed': {
      // Short horizontal shake (0..360ms), then a brief mirrored turn-away
      // (360..1100ms), then recovery. The Rust state machine enforces the 8s
      // cooldown on top of this.
      const pose = idlePose(ctx)
      let offsetX = 0
      let flipX = false
      let extraScale = 1
      if (t < 360) {
        const decay = 1 - t / 360
        offsetX = 7 * Math.sin((2 * Math.PI * t) / 70) * decay
        extraScale = 1 + 0.012 * Math.abs(Math.sin((Math.PI * t) / 90)) * decay
      } else if (t < 1100) {
        flipX = true
        offsetX = -4
      } else if (t < 1300) {
        const k = (t - 1100) / 200
        offsetX = -4 * (1 - k)
      }
      return { ...pose, offsetX, flipX, extraScale }
    }
    case 'Land': {
      // Visual settle is driven by PetPhysicsEngine's 260ms landing curve.
      return idlePose(ctx)
    }
    case 'Observe': {
      // Leans in slightly while the renderer applies gaze tilt.
      const lean = t < 400 ? 3 * Math.sin((Math.PI * t) / 400) : 2.5 * Math.sin(Math.min(1, (t - 400) / 1800) * Math.PI * 0.5)
      return { ...idlePose(ctx), offsetX: lean }
    }
    case 'HairTuck': {
      const { name, anim } = resolveAnim(lookup, 'greet', 'happy')
      if (!anim) return idlePose(ctx)
      const span = dur !== undefined && Number.isFinite(dur) ? Math.min(dur, 1500) : 1500
      return basePose(name, onceOrLoopFrame(anim, t, span), { offsetX: t < 500 ? -1.5 : 0 })
    }
    case 'LookAway': {
      const pose = idlePose(ctx)
      const away = dur === undefined || !Number.isFinite(dur) ? t < 2200 : t < dur * 0.8
      return { ...pose, flipX: away, offsetX: away ? -3 : 0 }
    }
    case 'Stopped': {
      const { name, anim } = resolveAnim(lookup, 'thinking', 'idle')
      if (!anim) return idlePose(ctx)
      return basePose(name, onceOrLoopFrame(anim, t, 1000))
    }
    case 'Idle':
    default:
      return idlePose(ctx)
  }
}

/** Duration used by the UI when the caller doesn't override it. */
export function defaultDurationMs(action: PetAction, voiceDurationMs?: number): number {
  const lead = action === 'Surprise' ? 55 : 150
  const base = Math.max(1800, lead + (voiceDurationMs ?? 650) + 310)
  switch (action) {
    case 'Surprise':
      return Math.max(900, lead + (voiceDurationMs ?? 650) + 310)
    case 'Annoyed':
      return Math.max(1800, lead + (voiceDurationMs ?? 650) + 310)
    case 'Greet':
    case 'Wake':
      return Math.max(base, 2200)
    case 'HeadPat':
      return Math.max(base, 2600)
    case 'Happy':
    case 'Done':
      return Math.max(base, 2400)
    case 'ReadBook':
    case 'TurnPage':
      return Math.max(base, 13000)
    case 'TeaBreak':
      return Math.max(base, 5600)
    case 'Sigh':
      return Math.max(base, 2400)
    case 'HairTuck':
      return Math.max(base, 2600)
    case 'LookAway':
      return Math.max(base, 2900)
    case 'Pondering':
      return Math.max(base, 3600)
    case 'Dozing':
      return Math.max(base, 4200)
    case 'Land':
      return Math.max(base, 900)
    case 'Observe':
      return Math.max(base, 3000)
    case 'Stopped':
      return Math.max(base, 1400)
    default:
      return base
  }
}
