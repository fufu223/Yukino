import { describe, expect, it } from 'vitest'
import {
  PetPhysicsEngine,
  breathScaleAt,
  clampTilt,
  landingScaleAt,
  velocityToTilt,
} from './PetPhysicsEngine'

function advance(engine: PetPhysicsEngine, ms: number, step = 1000 / 60) {
  let out = engine.tick(0, 0)
  let t = 0
  while (t < ms) {
    const dt = Math.min(step, ms - t)
    t += dt
    out = engine.tick(dt, t)
  }
  return out
}

describe('PetPhysicsEngine', () => {
  it('clamps drag tilt to -14..+14 degrees', () => {
    expect(clampTilt(40)).toBe(14)
    expect(clampTilt(-40)).toBe(-14)
    expect(velocityToTilt(0)).toBe(0)
    expect(velocityToTilt(10_000)).toBe(-14)
    expect(velocityToTilt(-10_000)).toBe(14)
    expect(velocityToTilt(Number.NaN)).toBe(0)
  })

  it('springs toward drag velocity target and converges', () => {
    const engine = new PetPhysicsEngine()
    engine.setDragging(true)
    engine.setDragVelocity(300) // target -10.8°
    let t = 0
    for (let i = 0; i < 90; i++) {
      t += 1000 / 60
      engine.tick(1000 / 60, t)
    }
    const angle = engine.getAngle()
    expect(angle).toBeLessThan(-8)
    expect(angle).toBeGreaterThanOrEqual(-14)
    // Reversing velocity drives the spring through zero to the other side.
    engine.setDragVelocity(-300)
    for (let i = 0; i < 120; i++) {
      t += 1000 / 60
      engine.tick(1000 / 60, t)
    }
    expect(engine.getAngle()).toBeGreaterThan(8)
    expect(engine.getAngle()).toBeLessThanOrEqual(14)
  })

  it('returns to upright after release without leaving the clamp', () => {
    const engine = new PetPhysicsEngine()
    engine.setDragging(true)
    engine.setDragVelocity(500)
    let t = 0
    for (let i = 0; i < 40; i++) {
      t += 1000 / 60
      engine.tick(1000 / 60, t)
    }
    expect(Math.abs(engine.getAngle())).toBeGreaterThan(5)
    engine.setDragging(false)
    for (let i = 0; i < 180; i++) {
      t += 1000 / 60
      engine.tick(1000 / 60, t)
      expect(Math.abs(engine.getAngle())).toBeLessThanOrEqual(14)
    }
    expect(Math.abs(engine.getAngle())).toBeLessThan(0.2)
  })

  it('landing curve follows 1.0 -> 0.93 -> 1.02 -> 1.0 over 260ms', () => {
    expect(landingScaleAt(0)).toBeCloseTo(1.0, 5)
    expect(landingScaleAt(260 * 0.22)).toBeCloseTo(0.93, 3)
    expect(landingScaleAt(260 * 0.62)).toBeCloseTo(1.02, 3)
    expect(landingScaleAt(260)).toBe(1.0)
    expect(landingScaleAt(1000)).toBe(1.0)
    // Monotonic segments: compress first, then rebound above 1, then settle.
    expect(landingScaleAt(260 * 0.1)).toBeLessThan(1)
    expect(landingScaleAt(260 * 0.45)).toBeGreaterThan(0.93)
    expect(landingScaleAt(260 * 0.45)).toBeLessThan(1)
    expect(landingScaleAt(260 * 0.8)).toBeGreaterThan(1)
    expect(landingScaleAt(260 * 0.8)).toBeLessThan(1.02)
  })

  it('triggerLanding emits squash and stretch through tick()', () => {
    const engine = new PetPhysicsEngine()
    let tr = engine.tick(16, 0)
    expect(tr.scaleY).toBe(1)
    engine.triggerLanding(1000)
    tr = engine.tick(16, 1000 + 260 * 0.22)
    expect(tr.scaleY).toBeCloseTo(0.93, 2)
    expect(tr.scaleX).toBeGreaterThan(1)
    tr = engine.tick(16, 1000 + 260 * 0.62)
    expect(tr.scaleY).toBeCloseTo(1.02, 2)
    expect(tr.scaleX).toBeLessThan(1)
    tr = engine.tick(16, 1000 + 300)
    expect(tr.scaleY).toBe(1)
    expect(tr.scaleX).toBe(1)
  })

  it('breathing oscillates between 1.000 and 1.012 with a 3.8s period', () => {
    expect(breathScaleAt(0)).toBeCloseTo(1.0, 6)
    expect(breathScaleAt(1900)).toBeCloseTo(1.012, 6)
    expect(breathScaleAt(3800)).toBeCloseTo(1.0, 6)
    let min = Infinity
    let max = -Infinity
    for (let t = 0; t <= 3800; t += 50) {
      const v = breathScaleAt(t)
      min = Math.min(min, v)
      max = Math.max(max, v)
    }
    expect(min).toBeCloseTo(1.0, 3)
    expect(max).toBeCloseTo(1.012, 3)
  })

  it('edge dock tilts 6 degrees toward the center', () => {
    const left = new PetPhysicsEngine()
    left.setEdgeDock('left')
    let tr = advance(left, 1200)
    expect(tr.angle).toBeGreaterThan(4.5)
    expect(tr.angle).toBeLessThanOrEqual(6.01)
    const right = new PetPhysicsEngine()
    right.setEdgeDock('right')
    tr = advance(right, 1200)
    expect(tr.angle).toBeLessThan(-4.5)
    expect(tr.angle).toBeGreaterThanOrEqual(-6.01)
    left.setEdgeDock('')
    tr = advance(left, 1500)
    expect(Math.abs(tr.angle)).toBeLessThan(0.2)
  })

  it('reduced motion lowers tilt, breath and landing amplitudes', () => {
    const normal = new PetPhysicsEngine()
    const reduced = new PetPhysicsEngine({ reducedMotion: true })
    normal.setDragging(true)
    reduced.setDragging(true)
    normal.setDragVelocity(400)
    reduced.setDragVelocity(400)
    normal.triggerLanding(0)
    reduced.triggerLanding(0)
    let a = normal.tick(16, 80)
    let b = reduced.tick(16, 80)
    expect(Math.abs(b.angle)).toBeLessThan(Math.abs(a.angle) + 1e-6)
    expect(Math.abs(b.scaleY - 1)).toBeLessThan(Math.abs(a.scaleY - 1) + 1e-6)
    expect(Math.abs(b.breathScale - 1)).toBeLessThan(Math.abs(a.breathScale - 1) + 1e-6)
    expect(breathScaleAt(1900, true)).toBeLessThan(breathScaleAt(1900, false))
  })

  it('handles large frame gaps without blowing up the spring', () => {
    const engine = new PetPhysicsEngine()
    engine.setDragging(true)
    engine.setDragVelocity(100_000)
    for (let i = 0; i < 20; i++) {
      const tr = engine.tick(5000, i * 5000)
      expect(Number.isFinite(tr.angle)).toBe(true)
      expect(Math.abs(tr.angle)).toBeLessThanOrEqual(14)
    }
  })

  it('paused engine freezes simulation', () => {
    const engine = new PetPhysicsEngine()
    engine.setDragging(true)
    engine.setDragVelocity(400)
    const before = advance(engine, 300)
    engine.setDragging(false)
    engine.setPaused(true)
    const frozen = engine.tick(1000, 1300)
    expect(frozen.angle).toBe(before.angle)
    engine.setPaused(false)
    const after = engine.tick(1000, 2300)
    expect(after.angle).not.toBe(before.angle)
  })
})
