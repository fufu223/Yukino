import type { RubySegment } from './types'

interface KuromojiToken {
  surface_form: string
  reading?: string
  pronunciation?: string
  pos?: string
}

interface KuromojiTokenizer {
  tokenize(text: string): KuromojiToken[]
}

interface KuromojiBuilder {
  builder(options: { dicPath: string }): {
    build(callback: (err: Error | null, tokenizer?: KuromojiTokenizer) => void): void
  }
}

declare global {
  interface Window {
    kuromoji?: KuromojiBuilder
  }
}

const KANJI_RE = /[\u3400-\u4dbf\u4e00-\u9fff々]/

export function katakanaToHiragana(text: string): string {
  return text.replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
}

/** Pure conversion from kuromoji tokens to ruby segments (used by tests too). */
export function rubyFromTokens(tokens: KuromojiToken[], original: string): RubySegment[] {
  if (!tokens.length || tokens.map((t) => t.surface_form).join('') !== original) {
    return [{ base: original, reading: '' }]
  }
  const segments: RubySegment[] = []
  for (const token of tokens) {
    const base = token.surface_form
    let reading = ''
    if (token.reading && token.reading !== '*' && KANJI_RE.test(base)) {
      const hira = katakanaToHiragana(token.reading)
      if (hira && hira !== base) reading = hira
    }
    if (!reading && segments.length && !segments[segments.length - 1].reading) {
      segments[segments.length - 1].base += base
    } else {
      segments.push({ base, reading })
    }
  }
  return segments
}

export function plainRuby(text: string): RubySegment[] {
  return [{ base: text, reading: '' }]
}

let tokenizer: KuromojiTokenizer | null = null
let initPromise: Promise<boolean> | null = null
let initFailed = false

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[data-yukino-kuromoji="1"]`)
    if (existing && window.kuromoji) {
      resolve()
      return
    }
    const script = existing ?? document.createElement('script')
    script.dataset.yukinoKuromoji = '1'
    script.src = src
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('kuromoji script failed to load'))
    if (!existing) document.head.appendChild(script)
  })
}

/**
 * Loads the browser kuromoji build + dictionary copied to /kuromoji/.
 * Safe to call repeatedly; resolves false if unavailable (the UI falls back to
 * plain text without ruby).
 */
export function initFurigana(): Promise<boolean> {
  if (tokenizer) return Promise.resolve(true)
  if (initPromise) return initPromise
  if (initFailed || typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false)
  }
  initPromise = (async () => {
    try {
      if (!window.kuromoji) await loadScript('/kuromoji/kuromoji.js')
      const builder = window.kuromoji
      if (!builder) throw new Error('window.kuromoji missing')
      tokenizer = await new Promise<KuromojiTokenizer>((resolve, reject) => {
        builder.builder({ dicPath: '/kuromoji/dict/' }).build((err, built) => {
          if (err || !built) reject(err ?? new Error('kuromoji builder failed'))
          else resolve(built)
        })
      })
      return true
    } catch (err) {
      initFailed = true
      console.warn('[furigana] kuromoji unavailable, falling back to plain text', err)
      return false
    }
  })()
  return initPromise
}

export function isFuriganaReady(): boolean {
  return tokenizer !== null
}

/** Synchronous ruby conversion; returns plain text when the dictionary is not ready. */
export function toRuby(text: string): RubySegment[] {
  if (!text) return []
  if (!tokenizer) return plainRuby(text)
  try {
    const tokens = tokenizer.tokenize(text)
    return rubyFromTokens(tokens, text)
  } catch {
    return plainRuby(text)
  }
}

/** Test seam: inject a tokenizer without loading the browser script. */
export function __setTokenizerForTests(t: KuromojiTokenizer | null): void {
  tokenizer = t
  initPromise = null
  initFailed = false
}
