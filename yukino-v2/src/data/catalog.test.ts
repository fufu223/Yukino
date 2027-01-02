import { describe, expect, it } from 'vitest'
import { VoicePicker, linesForAction, resolveScheduledForm, voiceCatalog } from './catalog'

describe('voice catalog data', () => {
  it('contains 56 recorded lines and 10 forms x 3 form lines', () => {
    expect(voiceCatalog.counts.recorded).toBe(56)
    expect(voiceCatalog.counts.formLines).toBe(30)
    expect(voiceCatalog.forms).toHaveLength(10)
    expect(voiceCatalog.lines).toHaveLength(56)
    for (const line of voiceCatalog.lines) {
      expect(line.jp.length).toBeGreaterThan(0)
      expect(line.cn.length).toBeGreaterThan(0)
      expect(line.ruby.map((s) => s.base).join('')).toBe(line.jp)
    }
    for (const form of voiceCatalog.forms) {
      expect(form.lines).toHaveLength(3)
      for (const line of form.lines) {
        expect(line.cn.length).toBeGreaterThan(0)
        expect(line.ruby.map((s) => s.base).join('')).toBe(line.jp)
      }
    }
  })

  it('drag and walk directions share their voice pools', () => {
    expect(linesForAction('DragRight').length).toBe(2)
    expect(linesForAction('WalkRight').length).toBe(1)
    expect(linesForAction('Greet').length).toBe(4)
    expect(linesForAction('HeadPat').length).toBe(7)
    expect(linesForAction('Annoyed').length).toBe(8)
  })

  it('shuffle bag cycles every line without immediate repeats', () => {
    let seed = 7
    const rng = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    const picker = new VoicePicker(rng)
    const seen = new Set<string>()
    let prev = ''
    for (let i = 0; i < 40; i++) {
      const line = picker.pickAction('HeadPat')!
      expect(line).not.toBeNull()
      expect(line.id).not.toBe(prev)
      prev = line.id ?? ''
      seen.add(prev)
    }
    expect(seen.size).toBe(7)
  })

  it('form line picker rotates the three outfit lines', () => {
    const picker = new VoicePicker(() => 0.1)
    const files = new Set<string>()
    for (let i = 0; i < 9; i++) files.add(picker.pickForm('default')!.file)
    expect([...files].sort()).toEqual([
      'form_v2_default_0.wav',
      'form_v2_default_1.wav',
      'form_v2_default_2.wav',
    ])
  })

  it('greeting picks morning/noon/night by hour', () => {
    const picker = new VoicePicker(() => 0.1)
    expect(picker.pickGreeting(8)?.id).toBe('start_morning')
    expect(picker.pickGreeting(13)?.id).toBe('start_noon')
    expect(picker.pickGreeting(22)?.id).toBe('start_night')
  })
})

describe('scheduled outfit switching', () => {
  it('uses weekend outfits, summer uniform and default', () => {
    expect(resolveScheduledForm(3, 6)).toBe('beret_date')
    expect(resolveScheduledForm(3, 0)).toBe('twintail_dress')
    expect(resolveScheduledForm(7, 2)).toBe('summer_uniform')
    expect(resolveScheduledForm(12, 2)).toBe('default')
  })

  it('falls back to default when an outfit is unavailable', () => {
    expect(resolveScheduledForm(3, 6, (id) => id === 'default')).toBe('default')
    expect(resolveScheduledForm(7, 2, (id) => id === 'summer_uniform')).toBe('summer_uniform')
  })
})
