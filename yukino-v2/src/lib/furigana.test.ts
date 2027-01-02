import { describe, expect, it } from 'vitest'
import { katakanaToHiragana, plainRuby, rubyFromTokens } from './furigana'

describe('furigana helpers', () => {
  it('converts katakana readings to hiragana', () => {
    expect(katakanaToHiragana('オツカレサマ')).toBe('おつかれさま')
    expect(katakanaToHiragana('アイスティー')).toBe('あいすてぃー')
    expect(katakanaToHiragana('漢字')).toBe('漢字')
  })

  it('builds ruby only for kanji tokens and preserves the original text', () => {
    const tokens = [
      { surface_form: 'お', reading: 'オ' },
      { surface_form: '疲れ様', reading: 'ツカレサマ' },
      { surface_form: 'です。', reading: 'デス。' },
    ]
    const ruby = rubyFromTokens(tokens, 'お疲れ様です。')
    expect(ruby).toEqual([
      { base: 'お', reading: '' },
      { base: '疲れ様', reading: 'つかれさま' },
      { base: 'です。', reading: '' },
    ])
    expect(ruby.map((s) => s.base).join('')).toBe('お疲れ様です。')
  })

  it('handles katakana words without adding redundant ruby', () => {
    const tokens = [
      { surface_form: 'アイスティー', reading: 'アイスティー' },
      { surface_form: 'を', reading: 'ヲ' },
      { surface_form: '飲む', reading: 'ノム' },
    ]
    const ruby = rubyFromTokens(tokens, 'アイスティーを飲む')
    expect(ruby).toEqual([
      { base: 'アイスティーを', reading: '' },
      { base: '飲む', reading: 'のむ' },
    ])
  })

  it('falls back to plain segments when token surfaces do not match', () => {
    const ruby = rubyFromTokens([{ surface_form: 'x', reading: 'エックス' }], 'different')
    expect(ruby).toEqual([{ base: 'different', reading: '' }])
    expect(plainRuby('雪乃')).toEqual([{ base: '雪乃', reading: '' }])
    expect(rubyFromTokens([], '')).toEqual([{ base: '', reading: '' }])
  })
})
