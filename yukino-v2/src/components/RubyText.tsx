import type { RubySegment } from '../lib/types'

interface RubyTextProps {
  segments: RubySegment[]
  showFurigana: boolean
  className?: string
  plainText?: string
}

/** Renders Japanese text with optional `<ruby>` readings. */
export function RubyText({ segments, showFurigana, className = '', plainText }: RubyTextProps) {
  if (!segments.length) {
    return <span className={`jp-text ${className}`}>{plainText ?? ''}</span>
  }
  return (
    <span className={`jp-text ruby-base ${className}`}>
      {segments.map((seg, i) =>
        showFurigana && seg.reading ? (
          <ruby key={i}>
            {seg.base}
            <rt>{seg.reading}</rt>
          </ruby>
        ) : (
          <span key={i}>{seg.base}</span>
        ),
      )}
    </span>
  )
}

export type BubbleDisplayMode = 'jp' | 'ruby' | 'bilingual'

export function modeFromSettings(showFurigana: boolean, bilingual: boolean): BubbleDisplayMode {
  if (bilingual) return 'bilingual'
  return showFurigana ? 'ruby' : 'jp'
}

export function cycleMode(mode: BubbleDisplayMode): BubbleDisplayMode {
  return mode === 'jp' ? 'ruby' : mode === 'ruby' ? 'bilingual' : 'jp'
}

export function modeLabel(mode: BubbleDisplayMode): string {
  return mode === 'jp' ? '纯日语' : mode === 'ruby' ? '振假名' : '日中对照'
}
