import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Languages, MessageCircle, Sparkles } from 'lucide-react'
import { api, emitEvent, EVENT, isTauri, makeRequestId, onEvent } from '../../lib/tauri'

type AskMode = 'chat' | 'translate'

export function QuickAskWindow() {
  const [input, setInput] = useState('')
  const [mode, setMode] = useState<AskMode>('chat')
  const [submitting, setSubmitting] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const composingRef = useRef(false)
  const mountedRef = useRef(true)

  const focusInput = () => {
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
  }

  useEffect(() => {
    mountedRef.current = true
    if (!isTauri()) return () => undefined
    focusInput()
    const onFocus = () => focusInput()
    window.addEventListener('focus', onFocus)
    let unlisten: (() => void) | undefined
    onEvent('quick-ask-open', () => {
      setInput('')
      setSubmitting(false)
      focusInput()
    }).then((fn) => {
      unlisten = fn
    })
    return () => {
      mountedRef.current = false
      window.removeEventListener('focus', onFocus)
      unlisten?.()
    }
  }, [])

  const submit = async () => {
    const text = input.trim()
    if (!text || submitting) return
    setSubmitting(true)
    const requestId = makeRequestId(mode === 'translate' ? 'tr' : 'ask')
    try {
      await api.aiSend({
        requestId,
        input: text,
        mode,
        sessionId: 1,
        speak: true,
        surface: 'bubble',
      })
      if (!mountedRef.current) return
      setInput('')
      await api.hideQuickAsk()
    } catch (err) {
      setSubmitting(false)
      emitEvent(EVENT.toast, { kind: 'error', message: `发送失败：${err instanceof Error ? err.message : String(err)}` }).catch(
        () => undefined,
      )
      focusInput()
    }
  }

  const close = () => {
    api.hideQuickAsk().catch(() => undefined)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
      return
    }
    if (e.key === 'Enter') {
      if (composingRef.current || e.nativeEvent.isComposing) return
      e.preventDefault()
      submit().catch(() => undefined)
    }
  }

  const isTranslate = mode === 'translate'
  const placeholder = isTranslate ? '粘贴要翻译的文字，Enter 立刻译成常体日语…' : '对雪乃说点什么…（Enter 发送，Esc 收起）'

  return (
    <div className="overlay-root window-root flex items-center justify-center px-2 py-2" onContextMenu={(e) => e.preventDefault()}>
      <div
        data-interactive="true"
        className="glass flex h-[60px] w-full items-center gap-2 rounded-[22px] px-2.5 shadow-[0_16px_40px_rgba(17,38,52,0.22)]"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent/10 text-accent-strong">
          {isTranslate ? <Languages size={17} /> : <Sparkles size={17} />}
        </span>
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          onCompositionStart={() => {
            composingRef.current = true
          }}
          onCompositionEnd={() => {
            composingRef.current = false
          }}
          placeholder={placeholder}
          aria-label={isTranslate ? '翻译输入' : '对雪乃说'}
          spellCheck={false}
          autoComplete="off"
          className="h-10 min-w-0 flex-1 bg-transparent px-1 text-[13.5px] text-ink outline-none placeholder:text-muted/90"
        />
        <button
          type="button"
          className={`flex h-8 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11px] font-semibold transition-colors ${
            isTranslate
              ? 'border-accent/30 bg-accent/10 text-accent-strong'
              : 'border-black/[0.08] bg-white/60 text-ink-soft hover:bg-white'
          }`}
          title={isTranslate ? '当前：翻译模式（点击切回对话）' : '当前：对话模式（点击切到翻译）'}
          aria-label="切换对话或翻译模式"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setMode(isTranslate ? 'chat' : 'translate')
            focusInput()
          }}
        >
          {isTranslate ? <Languages size={13} /> : <MessageCircle size={13} />}
          {isTranslate ? '翻译' : '对话'}
        </button>
        <button
          type="button"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent text-white shadow-[0_4px_12px_rgba(41,91,107,0.3)] transition-all hover:bg-accent-strong active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
          disabled={!input.trim() || submitting}
          title="发送"
          aria-label="发送"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            submit().catch(() => undefined)
          }}
        >
          <ArrowUp size={17} strokeWidth={2.4} />
        </button>
      </div>
    </div>
  )
}
