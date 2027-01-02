import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react'
import { EVENT, onEventTyped } from '../lib/tauri'
import type { ToastPayload } from '../lib/types'

export interface ToastItem {
  id: string
  kind: ToastPayload['kind']
  message: string
}

let localSeq = 0

/** Push a toast from anywhere in the current window (non-blocking). */
export function pushToast(kind: ToastPayload['kind'], message: string, id?: string): void {
  const payload: ToastPayload = { id: id ?? `local-${++localSeq}`, kind, message }
  window.dispatchEvent(new CustomEvent<ToastPayload>('yukino:toast', { detail: payload }))
}

const ICONS = {
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  error: XCircle,
} as const

export function ToastHost({ position = 'bottom-right' }: { position?: 'top-center' | 'bottom-center' | 'bottom-right' | 'bottom-left' }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  useEffect(() => {
    const dismiss = (id: string) => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
      const timer = timers.current.get(id)
      if (timer) {
        clearTimeout(timer)
        timers.current.delete(id)
      }
    }
    const push = (payload: ToastPayload) => {
      const id = payload.id || `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      setToasts((prev) => {
        const next = prev.filter((t) => t.id !== id)
        next.push({ id, kind: payload.kind || 'info', message: payload.message })
        return next.slice(-4)
      })
      const existing = timers.current.get(id)
      if (existing) clearTimeout(existing)
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), payload.kind === 'error' ? 5200 : 3600),
      )
    }
    const localListener = (e: Event) => push((e as CustomEvent<ToastPayload>).detail)
    window.addEventListener('yukino:toast', localListener)
    let unlisten: (() => void) | undefined
    onEventTyped(EVENT.toast, push).then((fn) => {
      unlisten = fn
    })
    return () => {
      window.removeEventListener('yukino:toast', localListener)
      unlisten?.()
      for (const timer of timers.current.values()) clearTimeout(timer)
      timers.current.clear()
    }
  }, [])

  const posClass =
    position === 'top-center'
      ? 'top-4 left-1/2 -translate-x-1/2 items-center'
      : position === 'bottom-center'
        ? 'bottom-5 left-1/2 -translate-x-1/2 items-center'
        : position === 'bottom-left'
          ? 'bottom-5 left-5 items-start'
          : 'bottom-5 right-5 items-end'

  return (
    <div className={`toast-stack ${posClass}`} aria-live="polite" aria-atomic="false">
      {toasts.map((t) => {
        const Icon = ICONS[t.kind] ?? Info
        return (
          <div key={t.id} className={`toast-item toast-${t.kind} animate-pop-in`} role="status">
            <Icon size={15} strokeWidth={2.1} className="mt-[2px] shrink-0 opacity-80" />
            <span className="min-w-0 flex-1 break-words">{t.message}</span>
            <button
              type="button"
              aria-label="关闭提示"
              className="icon-btn -mr-1 -mt-1 h-6 w-6 shrink-0 rounded-md"
              onClick={() => {
                setToasts((prev) => prev.filter((x) => x.id !== t.id))
                const timer = timers.current.get(t.id)
                if (timer) {
                  clearTimeout(timer)
                  timers.current.delete(t.id)
                }
              }}
            >
              <X size={13} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
