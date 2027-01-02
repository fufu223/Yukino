import type { FocusState } from '../../lib/types'

function formatRemaining(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Thin elliptical progress ring resting under the pet's feet during focus. */
export function FocusRing({ focus }: { focus: FocusState | null }) {
  if (!focus || !focus.active) return null
  const r = 24
  const circumference = 2 * Math.PI * r
  const progress = Math.max(0, Math.min(1, focus.progress))
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-[2px] flex flex-col items-center gap-[1px]">
      <div className="rounded-full bg-white/65 px-1.5 py-[1px] text-[9.5px] font-semibold tabular-nums leading-none tracking-wide text-accent-strong shadow-[0_1px_3px_rgba(17,38,52,0.12)] backdrop-blur-sm">
        {formatRemaining(focus.remainingSec)}
      </div>
      <svg width="60" height="18" viewBox="0 0 60 18" aria-hidden="true" className="overflow-visible">
        <g transform="translate(30 9) scale(1 0.32)">
          <circle r={r} fill="none" stroke="rgba(23,33,43,0.16)" strokeWidth="2.4" />
          <circle
            r={r}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - progress)}
            transform="rotate(-90)"
            style={{ transition: 'stroke-dashoffset 300ms linear' }}
          />
        </g>
      </svg>
    </div>
  )
}
