import { useRef, type RefObject } from 'react'
import {
  AlertCircle,
  Check,
  Copy,
  Languages,
  Loader2,
  MessageCircle,
  RotateCcw,
  Square,
  X,
} from 'lucide-react'
import { RubyText, modeLabel, type BubbleDisplayMode } from '../../components/RubyText'
import { Waveform } from '../../components/Waveform'
import type { RubySegment } from '../../lib/types'

export interface BubbleData {
  kind: 'line' | 'ai'
  text: string
  ruby: RubySegment[]
  cn: string
  source: 'pet' | 'tts' | 'translate' | 'quick'
  requestId?: string
  speechId?: string
  mode?: 'chat' | 'translate'
  streaming: boolean
  speaking: boolean
  silent: boolean
  error?: string
  stopped?: boolean
  provider?: string
}

interface SpeechBubbleProps {
  data: BubbleData
  displayMode: BubbleDisplayMode
  showFurigana: boolean
  copied: boolean
  rms: number
  innerRef: RefObject<HTMLDivElement | null>
  onCycleMode: () => void
  onCopy: () => void
  onStop: () => void
  onReplay: () => void
  onClose: () => void
}

function eyebrow(data: BubbleData): string {
  if (data.mode === 'translate') return '日语译文'
  if (data.kind === 'ai') return '雪之下雪乃'
  if (data.source === 'tts') return '朗读'
  return '雪之下雪乃'
}

export function SpeechBubble({
  data,
  displayMode,
  showFurigana,
  copied,
  rms,
  innerRef,
  onCycleMode,
  onCopy,
  onStop,
  onReplay,
  onClose,
}: SpeechBubbleProps) {
  const showCn = displayMode === 'bilingual' && Boolean(data.cn)
  const hasText = Boolean(data.text.trim())
  const busy = data.streaming || data.speaking
  const footerRef = useRef<HTMLDivElement>(null)

  return (
    <div
      ref={innerRef}
      data-interactive="true"
      role="status"
      aria-live="polite"
      className="glass animate-pop-in pointer-events-auto relative min-w-[150px] max-w-[300px] rounded-[18px] px-3.5 pb-2.5 pt-3 text-left"
    >
      <div className="mb-1 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-accent-strong/75">
          {data.mode === 'translate' ? (
            <Languages size={11} strokeWidth={2.2} />
          ) : (
            <MessageCircle size={11} strokeWidth={2.2} />
          )}
          <span className="truncate">{eyebrow(data)}</span>
          {data.provider && (
            <span className="rounded-full border border-accent/15 bg-white/60 px-1.5 py-px text-[9px] font-medium normal-case tracking-normal text-muted">
              {data.provider === 'sovits' ? 'SoVITS' : data.provider === 'edge' ? 'Edge' : data.provider === 'form' ? '形态语音' : data.provider}
            </span>
          )}
          {data.stopped && (
            <span className="rounded-full border border-black/10 bg-black/[0.04] px-1.5 py-px text-[9px] font-medium normal-case tracking-normal text-ink-soft">
              已停止 · 文本已保留
            </span>
          )}
        </div>
        <button
          type="button"
          className="icon-btn -mr-1.5 -mt-1 h-6 w-6 rounded-lg"
          aria-label="关闭气泡"
          title="关闭"
          onClick={onClose}
        >
          <X size={13} />
        </button>
      </div>

      <div className="scroll-thin max-h-[220px] overflow-y-auto pr-0.5">
        {hasText ? (
          <RubyText
            segments={data.ruby.length ? data.ruby : [{ base: data.text, reading: '' }]}
            plainText={data.text}
            showFurigana={showFurigana}
            className="block text-[14px] leading-[1.85]"
          />
        ) : data.streaming ? (
          <div className="jp-text text-[14px] text-ink-soft">……</div>
        ) : null}
        {data.streaming && hasText && (
          <span className="ml-0.5 inline-block h-[0.95em] w-[2px] translate-y-[2px] animate-pulse rounded-full bg-accent/70 align-middle" />
        )}
        {showCn && (
          <div className="mt-2 border-t border-black/[0.07] pt-2">
            <div className="cn-text">{data.cn}</div>
          </div>
        )}
        {data.error && (
          <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-danger/20 bg-[#fff7f7] px-2 py-1.5 text-[11.5px] leading-relaxed text-[#8a3239]">
            <AlertCircle size={13} className="mt-[2px] shrink-0" />
            <span className="min-w-0 break-words">{data.error}</span>
          </div>
        )}
      </div>

      <div ref={footerRef} className="mt-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {data.speaking && !data.silent ? (
            <Waveform rms={rms} active className="shrink-0" />
          ) : data.streaming ? (
            <span className="flex items-center gap-1 text-[10.5px] text-muted">
              <Loader2 size={12} className="spin" />
              <span className="typing-dot inline-block h-1 w-1 rounded-full bg-accent" />
              <span className="typing-dot inline-block h-1 w-1 rounded-full bg-accent [animation-delay:160ms]" />
              <span className="typing-dot inline-block h-1 w-1 rounded-full bg-accent [animation-delay:320ms]" />
            </span>
          ) : (
            <span className="h-[18px]" />
          )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {hasText && (
            <button
              type="button"
              className="chip h-[24px] cursor-pointer gap-1 border-accent/15 bg-white/70 px-2 text-[10px] hover:bg-white"
              title="切换气泡显示：纯日语 / 振假名 / 日中对照"
              aria-label={`气泡显示：${modeLabel(displayMode)}`}
              onClick={onCycleMode}
            >
              <Languages size={11} />
              {modeLabel(displayMode)}
            </button>
          )}
          {hasText && (
            <button
              type="button"
              className="icon-btn h-7 w-7 rounded-lg"
              title={copied ? '已复制' : '复制文本'}
              aria-label={copied ? '已复制' : '复制文本'}
              onClick={onCopy}
            >
              {copied ? <Check size={14} className="text-ok" /> : <Copy size={14} />}
            </button>
          )}
          {hasText && !data.streaming && (
            <button
              type="button"
              className="icon-btn h-7 w-7 rounded-lg"
              title="重新朗读"
              aria-label="重新朗读"
              onClick={onReplay}
            >
              <RotateCcw size={13.5} />
            </button>
          )}
          {busy && (
            <button
              type="button"
              className="icon-btn h-7 w-7 rounded-lg text-danger hover:bg-danger/10"
              title="停止（保留已生成文本）"
              aria-label="停止"
              onClick={onStop}
            >
              <Square size={12} fill="currentColor" />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
