import { useEffect, useState } from 'react'
import { CalendarClock, Heart, RefreshCw, Sparkles, Timer, X } from 'lucide-react'
import { pushToast } from '../../components/ToastHost'
import { api, EVENT, onEventTyped } from '../../lib/tauri'
import type { FocusState, RelationshipEvent, RelationshipState } from '../../lib/types'

const STAGES: Record<string, { label: string; description: string }> = {
  A: { label: '初识', description: '礼貌而略带距离，简短回应，安静观察。' },
  B: { label: '熟悉', description: '距离稍微拉近，少了客套，开始主动搭话。' },
  C: { label: '信任', description: '更坦率地表达关心，偶尔露出真心话。' },
  D: { label: '亲近', description: '自然流露在意与依赖，把你放在很重要的位置。' },
}

const DIMENSIONS: Array<{ key: keyof Pick<RelationshipState, 'familiarity' | 'trust' | 'closeness' | 'initiative'>; label: string; hint: string }> = [
  { key: 'familiarity', label: '熟悉度', hint: '日常互动与陪伴的积累' },
  { key: 'trust', label: '信任', hint: '愿意把真心话交给对方' },
  { key: 'closeness', label: '亲近', hint: '相处时的松弛与依赖' },
  { key: 'initiative', label: '主动', hint: '主动关心、主动搭话' },
]

const SCORE_LABELS: Record<string, string> = {
  Familiarity: '熟悉',
  Trust: '信任',
  Closeness: '亲近',
  Initiative: '主动',
}

function eventLabel(type: string): string {
  switch (type) {
    case 'FocusCompleted':
      return '专注陪伴完成'
    case 'HeadPat':
      return '摸头'
    case 'Interaction':
      return '互动'
    default:
      return type
  }
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function parseScores(raw: string): Array<{ label: string; value: number }> {
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>
    return Object.entries(obj)
      .filter(([, v]) => typeof v === 'number' && v !== 0)
      .map(([k, v]) => ({ label: SCORE_LABELS[k] ?? k, value: v as number }))
  } catch {
    return []
  }
}

function formatRemaining(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

function FocusCard({ onCompleted }: { onCompleted: () => void }) {
  const [focus, setFocus] = useState<FocusState | null>(null)
  const [customMinutes, setCustomMinutes] = useState('30')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let mounted = true
    let unlisten: (() => void) | undefined
    api
      .focusState()
      .then((f) => {
        if (mounted) setFocus(f)
      })
      .catch(() => undefined)
    onEventTyped(EVENT.focus, (payload: FocusState) => {
      if (!mounted) return
      setFocus(payload)
      if (payload.completed) {
        pushToast('success', '专注完成，羁绊已记入 RelationshipEvents。')
        onCompleted()
      }
    })
      .then((fn) => {
        if (mounted) unlisten = fn
        else fn()
      })
      .catch(() => undefined)
    return () => {
      mounted = false
      unlisten?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const start = async (minutes: number) => {
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 240) {
      pushToast('warning', '专注时长需要是 1–240 分钟的整数。')
      return
    }
    setBusy(true)
    try {
      const next = await api.focusStart(Math.round(minutes))
      setFocus(next)
      pushToast('info', `已开始 ${Math.round(minutes)} 分钟专注陪伴，脚底细环会显示进度。`)
    } catch (err) {
      pushToast('error', `开始专注失败：${String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const cancel = async () => {
    setBusy(true)
    try {
      const next = await api.focusCancel()
      setFocus(next)
      pushToast('info', '已结束本次专注。')
    } catch (err) {
      pushToast('error', `结束专注失败：${String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const active = Boolean(focus?.active)
  const progress = Math.max(0, Math.min(1, focus?.progress ?? 0))
  const custom = Number(customMinutes)

  return (
    <section className="panel-card p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent-strong">
            <Timer size={15} />
          </span>
          <div>
            <h2 className="text-[13.5px] font-semibold text-ink">专注陪伴 2.0</h2>
            <p className="mt-0.5 text-[11px] text-muted">雪乃会安静读书并偶尔翻页，脚底细环显示进度；完成时写入羁绊事件并提升关系分。</p>
          </div>
        </div>
        {active && (
          <div className="text-right">
            <div className="font-display text-[22px] font-semibold leading-none tabular-nums text-accent-strong">
              {formatRemaining(focus?.remainingSec ?? 0)}
            </div>
            <div className="mt-0.5 text-[10px] text-muted">剩余时间</div>
          </div>
        )}
      </div>

      {active && (
        <div className="mb-3">
          <div className="h-[6px] overflow-hidden rounded-full bg-black/[0.06]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-accent/70 to-accent transition-[width] duration-500"
              style={{ width: `${progress * 100}%` }}
            />
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-muted">
            <span>进行中 · {Math.round((focus?.durationSec ?? 0) / 60)} 分钟</span>
            <span>{Math.round(progress * 100)}%</span>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {[5, 15, 25, 45].map((m) => (
          <button
            key={m}
            type="button"
            className="btn btn-ghost h-8 px-3 text-xs"
            disabled={active || busy}
            onClick={() => start(m)}
          >
            {m} 分钟
          </button>
        ))}
        <div className="ml-auto flex items-center gap-1.5">
          <label htmlFor="focus-custom" className="whitespace-nowrap text-[11px] text-muted">
            自定义
          </label>
          <input
            id="focus-custom"
            type="number"
            min={1}
            max={240}
            value={customMinutes}
            disabled={active || busy}
            onChange={(e) => setCustomMinutes(e.target.value)}
            className="field h-8 w-[72px] px-2 text-center text-[12px]"
            aria-label="自定义专注分钟数"
          />
          <span className="whitespace-nowrap text-[11px] text-muted">分钟</span>
          {active ? (
            <button type="button" className="btn btn-danger h-8 px-3 text-xs" disabled={busy} onClick={cancel}>
              <X size={13} />
              结束专注
            </button>
          ) : (
            <button type="button" className="btn btn-primary h-8 px-3 text-xs" disabled={busy || !customMinutes} onClick={() => start(custom)}>
              开始
            </button>
          )}
        </div>
      </div>
    </section>
  )
}

export function RelationshipTab({ refreshKey }: { refreshKey: number }) {
  const [state, setState] = useState<RelationshipState | null>(null)
  const [events, setEvents] = useState<RelationshipEvent[]>([])
  const [loading, setLoading] = useState(true)

  const load = async () => {
    try {
      const [rel, evs] = await Promise.all([api.dbGetRelationship(), api.dbGetRelationshipEvents(40)])
      setState(rel)
      setEvents(evs)
    } catch (err) {
      pushToast('error', `读取羁绊数据失败：${String(err)}`)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey])

  const stage = state ? STAGES[state.stage] ?? STAGES.A : STAGES.A
  const average = state
    ? (state.familiarity + state.trust + state.closeness + state.initiative) / 4
    : 0

  return (
    <div className="space-y-5">
      <FocusCard onCompleted={load} />
      <section className="panel-card overflow-hidden">
        <div className="flex items-center justify-between gap-4 bg-gradient-to-r from-accent/[0.09] via-transparent to-blush/[0.06] px-5 py-4">
          <div className="flex items-center gap-3.5">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent text-white shadow-[0_8px_20px_rgba(41,91,107,0.26)]">
              <Heart size={21} />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-display text-[22px] font-semibold leading-none text-ink">阶段 {state?.stage ?? 'A'}</span>
                <span className="chip border-blush/20 bg-blush/10 text-[#9a4a5d]">{stage.label}</span>
              </div>
              <p className="mt-1 text-[11.5px] text-ink-soft">{stage.description}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wider text-muted">综合羁绊</div>
              <div className="font-display text-[24px] font-semibold leading-none tabular-nums text-accent-strong">{average.toFixed(1)}</div>
            </div>
            <button type="button" className="icon-btn h-8 w-8 rounded-xl border border-black/[0.06] bg-white/70" title="刷新" aria-label="刷新羁绊数据" onClick={load}>
              <RefreshCw size={14} className={loading ? 'spin' : ''} />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-x-6 gap-y-4 px-5 py-4">
          {DIMENSIONS.map((dim) => {
            const value = state ? Number(state[dim.key] ?? 0) : 0
            const pct = Math.max(0, Math.min(100, value))
            return (
              <div key={dim.key}>
                <div className="mb-1 flex items-baseline justify-between gap-2">
                  <span className="text-[12px] font-semibold text-ink">
                    {dim.label}
                    <span className="ml-1.5 text-[10px] font-normal text-muted">{dim.hint}</span>
                  </span>
                  <span className="text-[11.5px] font-semibold tabular-nums text-accent-strong">{value.toFixed(1)}</span>
                </div>
                <div className="h-[6px] overflow-hidden rounded-full bg-black/[0.06]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-accent/75 to-accent transition-[width] duration-500"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            )
          })}
        </div>
        <div className="flex items-center gap-2 border-t border-black/[0.05] px-5 py-2.5 text-[10.5px] text-muted">
          <Sparkles size={12} className="text-accent/70" />
          完成一次专注陪伴会按 5 / 15 / 25 / 45 分钟分别累计关系分，并自动提升阶段（平均分 ≥ 20 / 45 / 70 进入 B / C / D）。
        </div>
      </section>

      <section>
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="text-[13.5px] font-semibold text-ink">陪伴事件</h2>
          <span className="text-[10.5px] text-muted">最近 {events.length} 条</span>
        </div>
        {events.length === 0 ? (
          <div className="panel-card flex flex-col items-center gap-2 px-6 py-9 text-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-accent/10 text-accent">
              <CalendarClock size={18} />
            </span>
            <div className="text-[13px] font-semibold text-ink">还没有羁绊事件</div>
            <div className="max-w-[300px] text-[11.5px] leading-relaxed text-muted">
              完成一次专注陪伴，或轻轻摸摸雪乃的头，这里就会留下你们相处的记录。
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {events.map((ev) => {
              const scores = parseScores(ev.scoreChanges)
              return (
                <article key={ev.id} className="panel-card flex items-start gap-3 px-3.5 py-3">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blush/10 text-blush">
                    <Heart size={14} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[12.5px] font-semibold text-ink">{eventLabel(ev.eventType)}</span>
                      {scores.map((s) => (
                        <span
                          key={s.label}
                          className={`rounded-full px-1.5 py-px text-[10px] font-medium ${
                            s.value >= 0 ? 'bg-ok/10 text-ok' : 'bg-danger/10 text-danger'
                          }`}
                        >
                          {s.label} {s.value > 0 ? '+' : ''}
                          {s.value}
                        </span>
                      ))}
                      <span className="ml-auto text-[10px] text-muted">{formatDate(ev.createdAt)}</span>
                    </div>
                    <p className="mt-1 break-words text-[12px] leading-relaxed text-ink-soft">{ev.description}</p>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
