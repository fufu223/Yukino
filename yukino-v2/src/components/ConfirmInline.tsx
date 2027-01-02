import { useState } from 'react'
import { Trash2 } from 'lucide-react'

interface ConfirmInlineProps {
  label?: string
  confirmLabel?: string
  cancelLabel?: string
  title: string
  description: string
  onConfirm: () => void | Promise<void>
  className?: string
}

/** Non-blocking inline confirmation; never uses window.confirm(). */
export function ConfirmInline({
  label = '删除',
  confirmLabel = '确认',
  cancelLabel = '取消',
  title,
  description,
  onConfirm,
  className = '',
}: ConfirmInlineProps) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  if (!open) {
    return (
      <button type="button" className={`btn btn-danger h-8 px-2.5 text-xs ${className}`} onClick={() => setOpen(true)}>
        <Trash2 size={13} />
        {label}
      </button>
    )
  }

  return (
    <div
      className={`flex items-center gap-2 rounded-xl border border-danger/25 bg-[#fff8f8] px-2.5 py-1.5 text-xs text-[#7d2f36] ${className}`}
      role="alertdialog"
      aria-label={title}
    >
      <div className="min-w-0">
        <div className="font-semibold">{title}</div>
        <div className="text-[11px] opacity-75">{description}</div>
      </div>
      <button
        type="button"
        className="btn btn-danger h-7 px-2 text-[11px]"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          try {
            await onConfirm()
            setOpen(false)
          } finally {
            setBusy(false)
          }
        }}
      >
        {confirmLabel}
      </button>
      <button type="button" className="btn btn-ghost h-7 px-2 text-[11px]" disabled={busy} onClick={() => setOpen(false)}>
        {cancelLabel}
      </button>
    </div>
  )
}
