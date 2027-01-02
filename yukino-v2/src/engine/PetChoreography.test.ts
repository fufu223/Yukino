import { describe, expect, it } from 'vitest'
import type { AnimationManifest, AnimationName } from '../lib/types'
import { poseAt, type AnimationLookup } from './PetChoreography'

function anim(frameCount: number, fps: number): AnimationManifest {
  return {
    frameCount,
    fps,
    frames: Array.from({ length: frameCount }, (_, i) => ({ x: i * 10, y: 0, w: 10, h: 10 })),
    frameNames: Array.from({ length: frameCount }, (_, i) => `f_${i}`),
  }
}

function lookup(frameCount: number, fps: number): AnimationLookup {
  const map = new Map<AnimationName, AnimationManifest>()
  for (const name of ['idle', 'thinking', 'reading', 'resting', 'greet', 'headpat', 'happy', 'walk'] as AnimationName[]) {
    map.set(name, anim(frameCount, fps))
  }
  return (name) => map.get(name)
}

describe('PetChoreography dynamic frame counts', () => {
  it('works for 8-frame and 24-frame atlases using manifest fps', () => {
    const l8 = lookup(8, 1000 / 165)
    const l24 = lookup(24, 24)
    const p8 = poseAt({ action: 'Idle', elapsedMs: 330, lookup: l8 })
    const p24 = poseAt({ action: 'Idle', elapsedMs: 330, lookup: l24 })
    expect(p8.animation).toBe('idle')
    expect(p8.frameIndex).toBe(2) // 330ms * 6.06fps = 2 frames
    expect(p24.frameIndex).toBe(7) // 330ms * 24fps = 7.92 -> 7
    expect(poseAt({ action: 'WalkRight', elapsedMs: 1000, lookup: l24 }).frameIndex).toBe(0)
    expect(poseAt({ action: 'WalkLeft', elapsedMs: 500, lookup: l8 }).flipX).toBe(true)
  })

  it('cycle-with-hold rests on frame 0 during the hold window', () => {
    const l8 = lookup(8, 8) // active 1000ms
    expect(poseAt({ action: 'Idle', elapsedMs: 0, lookup: l8 }).frameIndex).toBe(0)
    expect(poseAt({ action: 'Idle', elapsedMs: 250, lookup: l8 }).frameIndex).toBe(2)
    expect(poseAt({ action: 'Idle', elapsedMs: 1100, lookup: l8 }).frameIndex).toBe(0)
    expect(poseAt({ action: 'Idle', elapsedMs: 4000, lookup: l8 }).frameIndex).toBe(0)
    expect(poseAt({ action: 'Idle', elapsedMs: 5000, lookup: l8 }).frameIndex).toBe(6)
  })

  it('spreads frames over finite action duration', () => {
    const l24 = lookup(24, 24)
    expect(poseAt({ action: 'Greet', elapsedMs: 0, durationMs: 2400, lookup: l24 }).frameIndex).toBe(0)
    expect(poseAt({ action: 'Greet', elapsedMs: 1200, durationMs: 2400, lookup: l24 }).frameIndex).toBe(12)
    expect(poseAt({ action: 'Greet', elapsedMs: 2399, durationMs: 2400, lookup: l24 }).frameIndex).toBe(23)
  })

  it('Surprise jumps 10px up and returns to ground', () => {
    const l = lookup(8, 8)
    expect(poseAt({ action: 'Surprise', elapsedMs: 0, durationMs: 1000, lookup: l }).offsetY).toBe(0)
    expect(poseAt({ action: 'Surprise', elapsedMs: 150, durationMs: 1000, lookup: l }).offsetY).toBeCloseTo(-10, 5)
    expect(poseAt({ action: 'Surprise', elapsedMs: 300, durationMs: 1000, lookup: l }).offsetY).toBeCloseTo(0, 5)
    expect(poseAt({ action: 'Surprise', elapsedMs: 600, durationMs: 1000, lookup: l }).offsetY).toBe(0)
  })

  it('Annoyed shakes then briefly turns away', () => {
    const l = lookup(8, 8)
    const shake = poseAt({ action: 'Annoyed', elapsedMs: 20, durationMs: 1800, lookup: l })
    expect(Math.abs(shake.offsetX)).toBeGreaterThan(1)
    expect(shake.flipX).toBe(false)
    const away = poseAt({ action: 'Annoyed', elapsedMs: 700, durationMs: 1800, lookup: l })
    expect(away.flipX).toBe(true)
    const back = poseAt({ action: 'Annoyed', elapsedMs: 1300, durationMs: 1800, lookup: l })
    expect(back.flipX).toBe(false)
  })

  it('LookAway turns away for most of its duration', () => {
    const l = lookup(8, 8)
    expect(poseAt({ action: 'LookAway', elapsedMs: 500, durationMs: 2900, lookup: l }).flipX).toBe(true)
    expect(poseAt({ action: 'LookAway', elapsedMs: 2500, durationMs: 2900, lookup: l }).flipX).toBe(false)
  })

  it('falls back gracefully when animations are missing', () => {
    const onlyIdle: AnimationLookup = (name) => (name === 'idle' ? anim(8, 8) : undefined)
    const p = poseAt({ action: 'HeadPat', elapsedMs: 300, durationMs: 2000, lookup: onlyIdle })
    expect(p.animation).toBe('idle')
    expect(Number.isFinite(p.frameIndex)).toBe(true)
    const none: AnimationLookup = () => undefined
    expect(poseAt({ action: 'Surprise', elapsedMs: 100, lookup: none }).animation).toBe('idle')
  })
})
