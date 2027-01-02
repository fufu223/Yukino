import { describe, expect, it } from 'vitest'
import { PetStateMachine } from './PetStateMachine'

describe('PetStateMachine (mirror of Rust priority contract)', () => {
  it('lets Surprise interrupt Greet and denies lower priority while active', () => {
    const sm = new PetStateMachine()
    expect(sm.request('Greet', 2000, 1000).accepted).toBe(true)
    const t = sm.request('Surprise', 1200, 1300)
    expect(t.accepted).toBe(true)
    expect(t.interrupted).toBe('Greet')
    const denied = sm.request('Observe', undefined, 1400)
    expect(denied.accepted).toBe(false)
    expect(denied.reason).toEqual({ type: 'higher-priority', action: 'Surprise' })
    expect(sm.request('Observe', undefined, 2600).accepted).toBe(true)
  })

  it('makes drag exclusive until Land', () => {
    const sm = new PetStateMachine()
    expect(sm.request('DragRight', undefined, 0).accepted).toBe(true)
    expect(sm.request('Surprise', 1200, 100).reason).toEqual({ type: 'dragging' })
    expect(sm.request('DragLeft', undefined, 150).accepted).toBe(true)
    const land = sm.request('Land', 600, 200)
    expect(land.accepted).toBe(true)
    expect(land.interrupted).toBe('DragLeft')
  })

  it('enforces the 8s Annoyed cooldown while allowing refresh', () => {
    const sm = new PetStateMachine()
    expect(sm.request('Annoyed', 1800, 10_000).accepted).toBe(true)
    expect(sm.request('Annoyed', 1800, 11_000).accepted).toBe(true)
    sm.tick(13_000)
    expect(sm.current).toBe('Idle')
    expect(sm.request('Greet', 1000, 13_100).accepted).toBe(true)
    expect(sm.request('Annoyed', 1800, 13_200).reason).toEqual({ type: 'cooldown' })
    expect(sm.request('Annoyed', 1800, 18_000).accepted).toBe(true)
  })

  it('keeps reading in focus mode and returns to reading after temporary actions', () => {
    const sm = new PetStateMachine()
    sm.setFocusActive(true)
    sm.request('ReadBook', undefined, 0)
    expect(sm.request('TeaBreak', 5000, 1000).accepted).toBe(false)
    sm.force('TurnPage', 3200, 2000)
    expect(sm.tick(5300)).toBe('ReadBook')
    expect(sm.request('FocusDone', 2400, 6000).accepted).toBe(true)
    expect(sm.tick(9000)).toBe('ReadBook')
    sm.setFocusActive(false)
    expect(sm.tick(10_000)).toBe('Idle')
  })

  it('expires temporary actions back to idle', () => {
    const sm = new PetStateMachine()
    sm.request('Happy', 2400, 100)
    expect(sm.tick(2499)).toBe('Happy')
    expect(sm.tick(2500)).toBe('Idle')
  })
})
