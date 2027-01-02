import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { useReducedMotion } from 'motion/react'
import {
  ensureValidFormId,
  resolveScheduledFormForDate,
  voiceCatalog,
  VoicePicker,
} from '../../data/catalog'
import { defaultDurationMs } from '../../engine/PetChoreography'
import type { IPetRenderer, IPetRendererExtras } from '../../engine/IPetRenderer'
import { PetPhysicsEngine } from '../../engine/PetPhysicsEngine'
import { PetStateMachine } from '../../engine/PetStateMachine'
import { createPetRenderer, modelIdFor, rendererKindFromSettings, type RendererKind } from '../../engine/RendererFactory'
import {
  api,
  emitEvent,
  EVENT,
  isTauri,
  onEvent,
  onEventTyped,
  type EventPayloads,
} from '../../lib/tauri'
import type {
  AiStreamPayload,
  AppSettings,
  CursorState,
  DockState,
  FocusState,
  FormChangedPayload,
  PetAction,
  PetCommandPayload,
  PetExpression,
  PetFormId,
  PetLayoutState,
  SpeechFinishedPayload,
  SpeechLevelPayload,
  SpeechStartPayload,
  VoiceLine,
} from '../../lib/types'
import { FocusRing } from './FocusRing'

const LATE_NIGHT_LINE: VoiceLine = {
  file: '',
  action: 'Ambient',
  jp: '……こんな時間まで起きてるの？早く寝なさい。',
  ruby: [
    { base: '……', reading: '' },
    { base: 'こんな', reading: '' },
    { base: '時間', reading: 'じかん' },
    { base: 'まで', reading: '' },
    { base: '起き', reading: 'おき' },
    { base: 'てるの？', reading: '' },
    { base: '早', reading: 'はや' },
    { base: 'く', reading: '' },
    { base: '寝', reading: 'ね' },
    { base: 'なさい。', reading: '' },
  ],
  cn: '……这个时间还没睡？快去睡觉。',
  durationMs: 5200,
}

const WELCOME_BACK_LINE: VoiceLine | undefined = voiceCatalog.lines.find((l) => l.id === 'return_1')

interface PressState {
  pointerId: number
  startX: number
  startY: number
  x: number
  y: number
  hit: 'head' | 'body'
  mode: 'none' | 'rub' | 'drag'
  startedAt: number
}

interface RubState {
  lastX: number
  lastDir: number
  travel: number
  reversals: number
  lastMoveAt: number
  progress: number
}

interface TriggerOpts {
  line?: VoiceLine | null
  silent?: boolean
  durationMs?: number
  expression?: PetExpression
  resetAmbient?: boolean
}

function expressionForAction(action: PetAction): PetExpression {
  switch (action) {
    case 'Greet':
    case 'Wake':
    case 'Happy':
    case 'Done':
      return 'smile'
    case 'HeadPat':
      return 'blush'
    case 'Surprise':
      return 'surprised'
    case 'Annoyed':
      return 'annoyed'
    case 'Sleepy':
    case 'Dozing':
      return 'sleepy'
    default:
      return 'neutral'
  }
}

function rendererLabel(kind: RendererKind): string {
  return kind === 'vrm' ? 'VRM' : kind === 'live2d' ? 'Live2D' : '2D 立绘'
}

export function PetView() {
  const rootRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const reducedMotion = Boolean(useReducedMotion())
  const reducedRef = useRef(reducedMotion)

  const [settings, setSettings] = useState<AppSettings | null>(null)
  const settingsRef = useRef<AppSettings | null>(null)
  const [layout, setLayout] = useState<PetLayoutState | null>(null)
  const layoutRef = useRef<PetLayoutState | null>(null)
  const [focus, setFocus] = useState<FocusState | null>(null)
  const focusRef = useRef<FocusState | null>(null)
  const [currentForm, setCurrentForm] = useState<PetFormId>('default')
  const currentFormRef = useRef<PetFormId>('default')
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const rendererRef = useRef<IPetRenderer | null>(null)
  const rendererExtrasRef = useRef<IPetRendererExtras | null>(null)
  const rendererKindRef = useRef<RendererKind>('sprite')
  const physicsRef = useRef(new PetPhysicsEngine({ reducedMotion }))
  const smRef = useRef(new PetStateMachine())
  const pickerRef = useRef(new VoicePicker())

  const cursorRef = useRef<CursorState | null>(null)
  const hoverSinceRef = useRef<number | null>(null)
  const dockHoverSentRef = useRef(false)
  const interactiveRef = useRef(false)
  const pressRef = useRef<PressState | null>(null)
  const rubRef = useRef<RubState>({ lastX: 0, lastDir: 0, travel: 0, reversals: 0, lastMoveAt: 0, progress: 0 })
  const draggingRef = useRef(false)
  const speakingRef = useRef(false)
  const focusActiveRef = useRef(false)
  const currentExpressionRef = useRef<PetExpression>('neutral')
  const actionRef = useRef<{ action: PetAction; startedAt: number; duration: number | null }>({
    action: 'Idle',
    startedAt: 0,
    duration: null,
  })
  const lastDrivenRef = useRef<PetAction>('Idle')
  const clickStateRef = useRef({ count: 0, lastAt: 0 })
  const singleTimerRef = useRef<number | null>(null)
  const exprTimerRef = useRef<number | null>(null)
  const rubIdleTimerRef = useRef<number | null>(null)
  const rubFadeTimerRef = useRef<number | null>(null)
  const rafRef = useRef<number>(0)
  const mountedRef = useRef(true)
  const lastFocusDoneRef = useRef(0)
  const lastPeekLineRef = useRef(0)
  const lastObserveRef = useRef(0)
  const lastRubTriggerRef = useRef(0)
  const lastAutoDateRef = useRef('')
  const nextAmbientAtRef = useRef(0)
  const nextMutterAtRef = useRef(0)
  const nextFocusTurnPageRef = useRef(0)
  const wheelDebounceRef = useRef<number | null>(null)
  const pendingScaleRef = useRef<number | null>(null)
  const focusDoneTimerRef = useRef<number | null>(null)

  const toast = (kind: 'info' | 'success' | 'warning' | 'error', message: string) => {
    emitEvent(EVENT.toast, { kind, message }).catch(() => undefined)
  }

  const applyExpression = (expr: PetExpression, holdMs?: number) => {
    const normalized = expr
    currentExpressionRef.current = normalized
    rendererRef.current?.setExpression(normalized)
    const extras = rendererExtrasRef.current
    if (extras) {
      if (normalized === 'blush') extras.setEffect('blush', 1)
      else extras.setEffect(focusActiveRef.current ? 'focus' : 'none', focusActiveRef.current ? 1 : 0)
    }
    if (exprTimerRef.current !== null) {
      window.clearTimeout(exprTimerRef.current)
      exprTimerRef.current = null
    }
    if (holdMs !== undefined && Number.isFinite(holdMs)) {
      exprTimerRef.current = window.setTimeout(() => {
        exprTimerRef.current = null
        currentExpressionRef.current = 'neutral'
        rendererRef.current?.setExpression('neutral')
        rendererExtrasRef.current?.setEffect(focusActiveRef.current ? 'focus' : 'none', focusActiveRef.current ? 1 : 0)
      }, holdMs)
    }
  }

  const resetAmbientTimers = (now = performance.now()) => {
    nextAmbientAtRef.current = now + 15_000
    nextMutterAtRef.current = now + 180_000 + Math.random() * 120_000
  }

  const triggerAction = (action: PetAction, opts: TriggerOpts = {}): boolean => {
    const renderer = rendererRef.current
    if (!renderer) return false
    const now = performance.now()
    const line = opts.line ?? null
    const dur = opts.durationMs ?? defaultDurationMs(action, line?.durationMs)
    const transition = smRef.current.request(action, dur, now)
    if (!transition.accepted) return false
    actionRef.current = { action, startedAt: now, duration: dur }
    lastDrivenRef.current = action
    renderer.setAction(action, dur)
    const expr = opts.expression ?? expressionForAction(action)
    applyExpression(expr, dur)
    if (line && !opts.silent) {
      api.playVoiceLine(line, false).catch(() => undefined)
    }
    if (opts.resetAmbient !== false) resetAmbientTimers(now)
    return true
  }

  const loadForm = async (formId: PetFormId): Promise<boolean> => {
    const renderer = rendererRef.current
    if (!renderer) return false
    try {
      await renderer.loadModel(formId)
      if (!mountedRef.current) return false
      currentFormRef.current = formId
      setCurrentForm(formId)
      return true
    } catch (err) {
      toast('error', `加载服装失败：${err instanceof Error ? err.message : String(err)}`)
      if (formId !== 'default') {
        try {
          await renderer.loadModel('default')
          currentFormRef.current = 'default'
          setCurrentForm('default')
        } catch {
          // ignore secondary failure
        }
      }
      return false
    }
  }

  const mountRenderer = async (kind: RendererKind, initialForm: PetFormId): Promise<boolean> => {
    const container = containerRef.current
    if (!container) return false
    const old = rendererRef.current
    if (old) {
      try {
        old.dispose()
      } catch {
        // ignore
      }
      rendererRef.current = null
      rendererExtrasRef.current = null
    }
    interactiveRef.current = false
    let r: IPetRenderer
    try {
      r = await createPetRenderer(kind)
      await r.mount(container)
    } catch (err) {
      toast('error', `${rendererLabel(kind)} 渲染器初始化失败：${err instanceof Error ? err.message : String(err)}`)
      if (kind !== 'sprite') {
        const fallbackOk = await mountRenderer('sprite', initialForm)
        if (settingsRef.current?.RendererMode === kind) {
          api
            .patchSettings({ RendererMode: 'sprite' })
            .then((s) => {
              settingsRef.current = s
              setSettings(s)
            })
            .catch(() => undefined)
        }
        return fallbackOk
      }
      return false
    }
    if (!mountedRef.current) {
      r.dispose()
      return false
    }
    rendererRef.current = r
    rendererKindRef.current = kind
    const extras = r as unknown as Partial<IPetRendererExtras>
    if (typeof extras.setReducedMotion === 'function' && typeof extras.setEffect === 'function') {
      const fullExtras = r as unknown as IPetRendererExtras
      rendererExtrasRef.current = fullExtras
      fullExtras.setReducedMotion(reducedRef.current)
    }
    try {
      if (kind === 'sprite') {
        const ok = await loadForm(initialForm)
        if (!ok) throw new Error('立绘加载失败')
      } else {
        const s = settingsRef.current
        const modelId = s ? modelIdFor(kind, s, initialForm) : ''
        if (!modelId.trim()) {
          throw new Error(kind === 'vrm' ? '未配置 VRM 模型路径' : '未配置 Live2D 模型路径')
        }
        await r.loadModel(modelId)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      toast('error', `${rendererLabel(kind)} 模型加载失败：${msg}。已回退为 2D 立绘。`)
      try {
        r.dispose()
      } catch {
        // ignore
      }
      rendererRef.current = null
      rendererExtrasRef.current = null
      if (kind !== 'sprite') {
        const fallbackOk = await mountRenderer('sprite', initialForm)
        // Revert the persisted mode so the next launch doesn't retry a broken
        // model; importing a valid model later re-enables the mode.
        if (settingsRef.current?.RendererMode === kind) {
          api
            .patchSettings({ RendererMode: 'sprite' })
            .then((s) => {
              settingsRef.current = s
              setSettings(s)
            })
            .catch(() => undefined)
        }
        return fallbackOk
      }
      return false
    }
    if (!mountedRef.current) return false
    // Sync the freshly mounted renderer with current state.
    r.setPaused(Boolean(layoutRef.current?.paused))
    const transform = physicsRef.current.tick(0, performance.now())
    r.setPhysics(transform)
    r.setAction(actionRef.current.action, actionRef.current.duration ?? undefined)
    r.setExpression(currentExpressionRef.current)
    rendererExtrasRef.current?.setEffect(focusActiveRef.current ? 'focus' : 'none', focusActiveRef.current ? 1 : 0)
    setReady(true)
    return true
  }

  const playFormLine = (formId: PetFormId) => {
    const line = pickerRef.current.pickForm(formId)
    if (!line) return
    const ok = triggerAction('Greet', { line, expression: 'smile' })
    if (!ok) {
      api.playVoiceLine(line, false).catch(() => undefined)
      applyExpression('smile', 2200)
    }
  }

  const triggerHeadPat = () => {
    const line = pickerRef.current.pick('HeadPat', currentFormRef.current)
    const ok = triggerAction('HeadPat', { line, expression: 'blush' })
    if (!ok) {
      const now = performance.now()
      smRef.current.force('HeadPat', 2600, now)
      actionRef.current = { action: 'HeadPat', startedAt: now, duration: 2600 }
      lastDrivenRef.current = 'HeadPat'
      rendererRef.current?.setAction('HeadPat', 2600)
      applyExpression('blush', 2600)
      if (line) api.playVoiceLine(line, false).catch(() => undefined)
    }
    rendererExtrasRef.current?.setEffect('blush', 1)
  }

  const triggerSurprise = () => {
    const line = pickerRef.current.pickAction('Surprise')
    const ok = triggerAction('Surprise', { line, expression: 'surprised', durationMs: defaultDurationMs('Surprise', line?.durationMs) })
    if (!ok) {
      const now = performance.now()
      smRef.current.force('Surprise', 1100, now)
      actionRef.current = { action: 'Surprise', startedAt: now, duration: 1100 }
      lastDrivenRef.current = 'Surprise'
      rendererRef.current?.setAction('Surprise', 1100)
      applyExpression('surprised', 1100)
      if (line) api.playVoiceLine(line, false).catch(() => undefined)
    }
  }

  const triggerAnnoyed = () => {
    const now = performance.now()
    const line = pickerRef.current.pickAction('Annoyed')
    const transition = smRef.current.request('Annoyed', 1800, now)
    if (!transition.accepted) {
      if (transition.reason?.type === 'higher-priority' && transition.reason.action === 'Surprise') {
        smRef.current.force('Annoyed', 1800, now)
      } else {
        return
      }
    }
    actionRef.current = { action: 'Annoyed', startedAt: now, duration: 1800 }
    lastDrivenRef.current = 'Annoyed'
    rendererRef.current?.setAction('Annoyed', 1800)
    applyExpression('annoyed', 1800)
    if (line) api.playVoiceLine(line, false).catch(() => undefined)
    resetAmbientTimers(now)
  }

  const triggerFocusDone = () => {
    const now = performance.now()
    if (now - lastFocusDoneRef.current < 1200) return
    lastFocusDoneRef.current = now
    const line = pickerRef.current.pickAction('FocusDone')
    triggerAction('FocusDone', { line, expression: 'smile', durationMs: defaultDurationMs('FocusDone', line?.durationMs) })
  }

  const fadeRubBlush = (delayMs: number) => {
    if (rubFadeTimerRef.current !== null) window.clearTimeout(rubFadeTimerRef.current)
    rubFadeTimerRef.current = window.setTimeout(() => {
      rubFadeTimerRef.current = null
      if (focusActiveRef.current) {
        rendererRef.current?.setExpression('neutral')
        rendererExtrasRef.current?.setEffect('focus', 1)
      } else if (smRef.current.current !== 'HeadPat') {
        rendererRef.current?.setExpression('neutral')
        rendererExtrasRef.current?.setEffect('none', 0)
      }
    }, delayMs)
  }

  const resetRubState = () => {
    rubRef.current = { lastX: 0, lastDir: 0, travel: 0, reversals: 0, lastMoveAt: 0, progress: 0 }
    if (rubIdleTimerRef.current !== null) {
      window.clearTimeout(rubIdleTimerRef.current)
      rubIdleTimerRef.current = null
    }
  }

  const finishPress = () => {
    const press = pressRef.current
    if (!press) return
    try {
      rootRef.current?.releasePointerCapture(press.pointerId)
    } catch {
      // ignore
    }
    if (press.mode === 'drag') {
      // Rust drag loop owns the rest; wait for pet-drag end.
      return
    }
    pressRef.current = null
    if (press.mode === 'rub') {
      resetRubState()
      fadeRubBlush(1500)
      return
    }
    // Plain click: single / double / triple logic.
    const now = performance.now()
    const cs = clickStateRef.current
    if (now - cs.lastAt > 340) cs.count = 0
    cs.count += 1
    cs.lastAt = now
    if (singleTimerRef.current !== null) {
      window.clearTimeout(singleTimerRef.current)
      singleTimerRef.current = null
    }
    if (cs.count >= 3) {
      cs.count = 0
      triggerAnnoyed()
      return
    }
    if (cs.count === 2) {
      triggerSurprise()
      return
    }
    const hit = press.hit
    singleTimerRef.current = window.setTimeout(() => {
      singleTimerRef.current = null
      if (clickStateRef.current.count === 1) {
        clickStateRef.current.count = 0
        if (hit === 'head') triggerHeadPat()
        else {
          const line = pickerRef.current.pick('Greet', currentFormRef.current)
          triggerAction('Greet', { line, expression: 'smile' })
        }
      }
    }, 300)
  }

  // ------------------------------------------------------------------ effects
  useEffect(() => {
    reducedRef.current = reducedMotion
    physicsRef.current.setReducedMotion(reducedMotion)
    rendererExtrasRef.current?.setReducedMotion(reducedMotion)
  }, [reducedMotion])

  // Debug/verification hook (read-only; used by scripts/cdp-eval.mjs).
  useEffect(() => {
    ;(window as unknown as Record<string, unknown>).__yukinoDebug = {
      getState: () => {
        const r = rendererRef.current as unknown as { getDebugState?: () => Record<string, unknown> } | null
        return {
          form: currentFormRef.current,
          action: smRef.current.current,
          ready,
          dragging: draggingRef.current,
          focusActive: focusActiveRef.current,
          rendererKind: rendererKindRef.current,
          renderer: r?.getDebugState ? r.getDebugState() : null,
          physics: physicsRef.current.getDebugState(),
          layout: layoutRef.current
            ? {
                scale: layoutRef.current.scale,
                dockedEdge: layoutRef.current.dockedEdge,
                peeked: layoutRef.current.peeked,
                paused: layoutRef.current.paused,
                forceClickThrough: layoutRef.current.forceClickThrough,
              }
            : null,
        }
      },
    }
    return () => {
      delete (window as unknown as Record<string, unknown>).__yukinoDebug
    }
  }, [ready])

  useEffect(() => {
    mountedRef.current = true
    const unlisteners: Array<() => void> = []
    const disposers: Array<() => void> = []
    if (!isTauri()) {
      setError('Tauri 桌面宿主未连接')
      return () => undefined
    }

    const bindPromises: Array<Promise<void>> = []
    const bind = <K extends keyof EventPayloads>(key: K, handler: (payload: EventPayloads[K]) => void) => {
      bindPromises.push(
        onEventTyped(key, handler)
          .then((fn) => {
            if (mountedRef.current) unlisteners.push(fn)
            else fn()
          })
          .catch(() => undefined),
      )
    }

    const init = async () => {
      try {
        const boot = await api.bootstrap()
        if (!mountedRef.current) return
        settingsRef.current = boot.settings
        setSettings(boot.settings)
        layoutRef.current = boot.layout
        setLayout(boot.layout)
        focusRef.current = boot.focus
        setFocus(boot.focus)
        physicsRef.current.setEdgeDock(boot.layout.dockedEdge)
        const auto = boot.settings.AutoSwitchForm
        const target: PetFormId = auto
          ? resolveScheduledFormForDate(new Date())
          : ensureValidFormId(boot.settings.PetFormId)
        currentFormRef.current = target
        setCurrentForm(target)
        lastAutoDateRef.current = new Date().toDateString()
        resetAmbientTimers()
        const kind = rendererKindFromSettings(boot.settings)
        const ok = await mountRenderer(kind, target)
        if (!ok && kind !== 'sprite') await mountRenderer('sprite', target)
        if (!mountedRef.current) return
        if (auto && target !== boot.settings.PetFormId) {
          api.setFormSelection(target, true, false).catch(() => undefined)
        }
        if (boot.focus.active) {
          focusActiveRef.current = true
          smRef.current.setFocusActive(true)
          const now = performance.now()
          smRef.current.request('ReadBook', undefined, now)
          lastDrivenRef.current = 'ReadBook'
          actionRef.current = { action: 'ReadBook', startedAt: now, duration: null }
          rendererRef.current?.setAction('ReadBook')
          rendererExtrasRef.current?.setEffect('focus', 1)
          nextFocusTurnPageRef.current = now + 38_000 + Math.random() * 30_000
        }
        // Startup greeting.
        window.setTimeout(() => {
          if (!mountedRef.current) return
          if (focusActiveRef.current) return
          const line = pickerRef.current.pickGreeting(new Date().getHours())
          triggerAction('Greet', { line, expression: 'smile', durationMs: Math.max(2200, defaultDurationMs('Greet', line?.durationMs)) })
        }, 850)
        api.ttsPrewarmForms(target).catch(() => undefined)
      } catch (err) {
        if (mountedRef.current) setError(err instanceof Error ? err.message : String(err))
      }
    }

    // ---- event listeners ----
    bind(EVENT.cursor, (payload: CursorState) => {
      cursorRef.current = payload
      const renderer = rendererRef.current
      if (renderer) {
        if (payload.insideGazeRadius && !draggingRef.current && !layoutRef.current?.paused) {
          renderer.setGaze(payload.normX, payload.normY)
        } else {
          renderer.setGaze(0, 0)
        }
      }
      const force = Boolean(layoutRef.current?.forceClickThrough) || Boolean(layoutRef.current?.paused)
      let hit: 'none' | 'head' | 'body' = 'none'
      if (renderer && !draggingRef.current && !force) {
        hit = renderer.hitTest(payload.petX, payload.petY)
      }
      const shouldInteractive = hit !== 'none' && !force && !draggingRef.current
      if (shouldInteractive !== interactiveRef.current) {
        interactiveRef.current = shouldInteractive
        api.setPetInteractive(shouldInteractive).catch(() => undefined)
      }
      if (hit !== 'none' && !force && !draggingRef.current) {
        const now = performance.now()
        if (hoverSinceRef.current === null) hoverSinceRef.current = now
        if (!dockHoverSentRef.current && now - hoverSinceRef.current >= 350) {
          dockHoverSentRef.current = true
          emitEvent('pet-dock-hover', { visible: true }).catch(() => undefined)
        }
        // Hovering still for 2.2s triggers a quiet "observed" glance (90s cooldown).
        if (
          now - hoverSinceRef.current >= 2200 &&
          smRef.current.current === 'Idle' &&
          now - lastObserveRef.current > 90_000 &&
          !speakingRef.current
        ) {
          lastObserveRef.current = now
          const line = pickerRef.current.pickAction('Observe')
          triggerAction('Observe', { line, expression: 'neutral', durationMs: 3000, resetAmbient: false })
        }
      } else {
        hoverSinceRef.current = null
        if (dockHoverSentRef.current) {
          dockHoverSentRef.current = false
          emitEvent('pet-dock-hover', { visible: false }).catch(() => undefined)
        }
      }
    })

    bind(EVENT.layout, (payload: PetLayoutState) => {
      const prev = layoutRef.current
      layoutRef.current = payload
      setLayout(payload)
      physicsRef.current.setEdgeDock(payload.dockedEdge)
      const paused = Boolean(payload.paused)
      physicsRef.current.setPaused(paused)
      rendererRef.current?.setPaused(paused)
      if (paused) {
        rendererRef.current?.setGaze(0, 0)
        interactiveRef.current = false
        if (dockHoverSentRef.current) {
          dockHoverSentRef.current = false
          emitEvent('pet-dock-hover', { visible: false }).catch(() => undefined)
        }
      }
      if (prev && prev.scale !== payload.scale) {
        // Layout scale changed (Ctrl+wheel or panel): keep physics rest state.
        physicsRef.current.reset()
      }
    })

    bind(EVENT.fullscreen, (payload) => {
      const l = layoutRef.current
      if (l && l.fullscreenActive !== payload.active) {
        layoutRef.current = { ...l, fullscreenActive: payload.active, fullscreenMode: payload.mode }
      }
    })

    bind(EVENT.focus, (payload: FocusState) => {
      focusRef.current = payload
      setFocus(payload)
      const now = performance.now()
      if (payload.active) {
        focusActiveRef.current = true
        smRef.current.setFocusActive(true)
        if (smRef.current.current !== 'ReadBook') {
          const tr = smRef.current.request('ReadBook', undefined, now)
          if (tr.accepted) {
            actionRef.current = { action: 'ReadBook', startedAt: now, duration: null }
            lastDrivenRef.current = 'ReadBook'
            rendererRef.current?.setAction('ReadBook')
          }
        }
        rendererExtrasRef.current?.setEffect('focus', 1)
        nextFocusTurnPageRef.current = now + 38_000 + Math.random() * 30_000
      } else {
        focusActiveRef.current = false
        smRef.current.setFocusActive(false)
        rendererExtrasRef.current?.setEffect('none', 0)
        if (['ReadBook', 'TurnPage', 'FocusDone'].includes(smRef.current.current)) {
          smRef.current.force('Idle', undefined, now)
          lastDrivenRef.current = 'Idle'
          actionRef.current = { action: 'Idle', startedAt: now, duration: null }
          rendererRef.current?.setAction('Idle')
          currentExpressionRef.current = 'neutral'
          rendererRef.current?.setExpression('neutral')
        }
        nextFocusTurnPageRef.current = 0
      }
    })

    bind(EVENT.dock, (payload: DockState) => {
      physicsRef.current.setEdgeDock(payload.edge)
      const l = layoutRef.current
      if (l) layoutRef.current = { ...l, dockedEdge: payload.edge, peeked: payload.peeked }
      if (payload.peeked && payload.edge) {
        const now = performance.now()
        if (now - lastPeekLineRef.current > 30_000 && smRef.current.current === 'Idle') {
          lastPeekLineRef.current = now
          const line = pickerRef.current.pickAction('Observe')
          triggerAction('Observe', { line, expression: 'neutral', durationMs: 3000, resetAmbient: false })
        }
      }
    })

    bind(EVENT.petCommand, (payload: PetCommandPayload) => {
      const action = payload.action
      if (action === 'FocusDone') {
        triggerFocusDone()
        return
      }
      if (action === 'RecallJump') {
        if (focusActiveRef.current) return
        const now = performance.now()
        smRef.current.force('Happy', 1500, now)
        actionRef.current = { action: 'Happy', startedAt: now, duration: 1500 }
        lastDrivenRef.current = 'Happy'
        rendererRef.current?.setAction('Happy', 1500)
        applyExpression('smile', 1500)
        resetAmbientTimers(now)
        return
      }
      if (action === 'HeadPat') {
        triggerHeadPat()
        return
      }
      if (action === 'Annoyed') {
        triggerAnnoyed()
        return
      }
      if (action === 'Surprise') {
        triggerSurprise()
        return
      }
      const known: PetAction[] = [
        'Idle', 'Greet', 'Happy', 'Done', 'Stopped', 'Failed', 'Think', 'Observe', 'Wake',
        'Mutter', 'ReadBook', 'TeaBreak', 'Sigh', 'HairTuck', 'LookAway', 'TurnPage', 'Pondering', 'Dozing', 'Sleepy', 'Land',
      ]
      if (known.includes(action as PetAction)) {
        const a = action as PetAction
        const line = a === 'Greet' || a === 'Happy' ? pickerRef.current.pick(a, currentFormRef.current) : null
        triggerAction(a, { line, silent: payload.silent || !line, durationMs: payload.durationMs })
      }
    })

    bind(EVENT.formChanged, (payload: FormChangedPayload) => {
      const formId = ensureValidFormId(payload.formId)
      if (settingsRef.current) {
        settingsRef.current = {
          ...settingsRef.current,
          PetFormId: formId,
          AutoSwitchForm: payload.autoSwitch,
        }
      }
      if (formId === currentFormRef.current) {
        if (payload.playLine) playFormLine(formId)
        return
      }
      currentFormRef.current = formId
      setCurrentForm(formId)
      if (rendererKindRef.current === 'sprite') {
        loadForm(formId).then((ok) => {
          if (ok && payload.playLine) playFormLine(formId)
        })
      } else if (payload.playLine) {
        playFormLine(formId)
      }
    })

    bind(EVENT.settingsUpdated, (payload: AppSettings) => {
      const prev = settingsRef.current
      settingsRef.current = payload
      setSettings(payload)
      const kindChanged = !prev || prev.RendererMode !== payload.RendererMode
      const pathChanged =
        !prev ||
        prev.VrmModelPath !== payload.VrmModelPath ||
        prev.Live2DModelPath !== payload.Live2DModelPath
      if (kindChanged || pathChanged) {
        const kind = rendererKindFromSettings(payload)
        const shouldRemount = kind !== rendererKindRef.current || (kind !== 'sprite' && pathChanged)
        if (shouldRemount) {
          mountRenderer(kind, currentFormRef.current).then((ok) => {
            if (!ok && kind !== 'sprite') {
              mountRenderer('sprite', currentFormRef.current).catch(() => undefined)
            }
          })
        }
      }
    })

    bind(EVENT.petDrag, (payload: { phase: 'start' | 'move' | 'end'; vx?: number; vy?: number; snappedEdge?: '' | 'left' | 'right' }) => {
      const now = performance.now()
      if (payload.phase === 'start') {
        draggingRef.current = true
        pressRef.current = null
        resetRubState()
        physicsRef.current.setDragging(true)
        hoverSinceRef.current = null
        if (dockHoverSentRef.current) {
          dockHoverSentRef.current = false
          emitEvent('pet-dock-hover', { visible: false }).catch(() => undefined)
        }
        if (singleTimerRef.current !== null) {
          window.clearTimeout(singleTimerRef.current)
          singleTimerRef.current = null
        }
        clickStateRef.current.count = 0
      } else if (payload.phase === 'move') {
        const vx = payload.vx ?? 0
        const vy = payload.vy ?? 0
        physicsRef.current.setDragVelocity(vx, vy)
        const dir: PetAction = vx >= 0 ? 'DragRight' : 'DragLeft'
        if (smRef.current.current !== dir) {
          smRef.current.force(dir, undefined, now)
          actionRef.current = { action: dir, startedAt: now, duration: null }
          lastDrivenRef.current = dir
          rendererRef.current?.setAction(dir)
          applyExpression('neutral')
        }
      } else {
        draggingRef.current = false
        pressRef.current = null
        physicsRef.current.setDragging(false)
        physicsRef.current.triggerLanding(now)
        const edge = payload.snappedEdge ?? ''
        physicsRef.current.setEdgeDock(edge)
        const line = pickerRef.current.pickAction('Land')
        const dur = defaultDurationMs('Land', line?.durationMs)
        smRef.current.force('Land', dur, now)
        actionRef.current = { action: 'Land', startedAt: now, duration: dur }
        lastDrivenRef.current = 'Land'
        rendererRef.current?.setAction('Land', dur)
        applyExpression('neutral', dur)
        if (line) api.playVoiceLine(line, false).catch(() => undefined)
        resetAmbientTimers(now)
        interactiveRef.current = false
      }
    })

    bind(EVENT.speechStart, (_payload: SpeechStartPayload) => {
      speakingRef.current = true
    })
    bind(EVENT.speechFinished, (_payload: SpeechFinishedPayload) => {
      speakingRef.current = false
      rendererRef.current?.setLipSync(0)
    })
    bind(EVENT.speechLevel, (payload: SpeechLevelPayload) => {
      rendererRef.current?.setLipSync(payload.active ? payload.rms : 0)
    })

    bind(EVENT.aiStream, (payload: AiStreamPayload) => {
      if (payload.kind === 'start') {
        triggerAction('Think', { silent: true, expression: 'neutral', resetAmbient: true })
      } else if (payload.kind === 'done') {
        triggerAction('Done', { silent: true, expression: 'smile', durationMs: 2600, resetAmbient: true })
      } else if (payload.kind === 'stopped') {
        triggerAction('Stopped', { silent: true, expression: 'neutral', durationMs: 1600, resetAmbient: true })
      } else if (payload.kind === 'error') {
        triggerAction('Failed', { silent: true, expression: 'annoyed', durationMs: 2000, resetAmbient: true })
      }
    })

    bind(EVENT.ambientReminder, (payload: { kind: 'late-night-code' | 'welcome-back' }) => {
      if (payload.kind === 'welcome-back') {
        triggerAction('Wake', {
          line: WELCOME_BACK_LINE ?? pickerRef.current.pickAction('Wake'),
          expression: 'smile',
          resetAmbient: true,
        })
      } else {
        triggerAction('Mutter', {
          line: LATE_NIGHT_LINE,
          expression: 'neutral',
          durationMs: 5200,
          resetAmbient: true,
        })
      }
    })

    bind(EVENT.petVisibility, (payload: { visible: boolean }) => {
      if (!payload.visible) {
        interactiveRef.current = false
        hoverSinceRef.current = null
        if (dockHoverSentRef.current) {
          dockHoverSentRef.current = false
          emitEvent('pet-dock-hover', { visible: false }).catch(() => undefined)
        }
      }
    })

    // ---- DOM listeners ----
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      const base = pendingScaleRef.current ?? settingsRef.current?.PetScale ?? layoutRef.current?.scale ?? 1
      const step = e.deltaY < 0 ? 0.05 : -0.05
      const next = Math.max(0.75, Math.min(2, Math.round((base + step) * 100) / 100))
      pendingScaleRef.current = next
      if (wheelDebounceRef.current !== null) window.clearTimeout(wheelDebounceRef.current)
      wheelDebounceRef.current = window.setTimeout(() => {
        wheelDebounceRef.current = null
        const value = pendingScaleRef.current
        pendingScaleRef.current = null
        if (value !== null) {
          api.setPetScale(value).catch(() => undefined)
        }
      }, 90)
    }
    window.addEventListener('wheel', onWheel, { passive: false })
    disposers.push(() => window.removeEventListener('wheel', onWheel))

    const onVisibility = () => {
      const paused = document.hidden || Boolean(layoutRef.current?.paused)
      rendererRef.current?.setPaused(paused)
      if (document.hidden) {
        rendererRef.current?.setGaze(0, 0)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    disposers.push(() => document.removeEventListener('visibilitychange', onVisibility))

    // ---- main rAF loop (physics + state machine + ambient) ----
    let last = performance.now()
    const loop = (now: number) => {
      if (!mountedRef.current) return
      rafRef.current = requestAnimationFrame(loop)
      const dt = Math.min(64, Math.max(0, now - last))
      last = now
      const l = layoutRef.current
      const paused = Boolean(l?.paused) || document.hidden
      physicsRef.current.setPaused(paused)
      const transform = physicsRef.current.tick(dt, now)
      rendererRef.current?.setPhysics(transform)

      const sm = smRef.current
      const cur = sm.tick(now)
      if (cur !== lastDrivenRef.current) {
        lastDrivenRef.current = cur
        const remaining = sm.remainingMs(now)
        const dur = Number.isFinite(remaining) && remaining > 0 ? remaining : undefined
        actionRef.current = { action: cur, startedAt: now, duration: dur ?? null }
        rendererRef.current?.setAction(cur, dur)
        if (cur === 'Idle') {
          currentExpressionRef.current = 'neutral'
          rendererRef.current?.setExpression('neutral')
          rendererExtrasRef.current?.setEffect(focusActiveRef.current ? 'focus' : 'none', focusActiveRef.current ? 1 : 0)
        }
      }

      if (paused || draggingRef.current) return
      // Focus: occasional page turns while reading.
      if (focusActiveRef.current) {
        if (sm.current === 'ReadBook' && now >= nextFocusTurnPageRef.current) {
          nextFocusTurnPageRef.current = now + 38_000 + Math.random() * 30_000
          sm.force('TurnPage', 3200, now)
          actionRef.current = { action: 'TurnPage', startedAt: now, duration: 3200 }
          lastDrivenRef.current = 'TurnPage'
          rendererRef.current?.setAction('TurnPage', 3200)
        }
        return
      }
      // Idle ambient & mutter.
      if (sm.current !== 'Idle' || speakingRef.current || pressRef.current) return
      if (now >= nextMutterAtRef.current) {
        resetAmbientTimers(now)
        const line = pickerRef.current.pickAction('Mutter')
        triggerAction('Mutter', { line, expression: 'neutral', resetAmbient: false })
      } else if (now >= nextAmbientAtRef.current) {
        resetAmbientTimers(now)
        const choices: Array<{ action: PetAction; duration: number }> = [
          { action: 'Sigh', duration: 2400 },
          { action: 'ReadBook', duration: 13_000 },
          { action: 'TeaBreak', duration: 5600 },
          { action: 'HairTuck', duration: 2600 },
          { action: 'LookAway', duration: 2900 },
          { action: 'Pondering', duration: 3600 },
          { action: 'Dozing', duration: 4200 },
        ]
        const pick = choices[Math.floor(Math.random() * choices.length)]
        triggerAction(pick.action, { silent: true, expression: 'neutral', durationMs: pick.duration, resetAmbient: false })
      }
    }
    rafRef.current = requestAnimationFrame(loop)
    disposers.push(() => cancelAnimationFrame(rafRef.current))

    // Daily auto-switch check.
    const autoTimer = window.setInterval(() => {
      const s = settingsRef.current
      if (!s?.AutoSwitchForm) return
      const today = new Date().toDateString()
      if (today === lastAutoDateRef.current) return
      lastAutoDateRef.current = today
      const target = resolveScheduledFormForDate(new Date())
      if (target !== currentFormRef.current) {
        api.setFormSelection(target, true, true).catch(() => undefined)
      }
    }, 60_000)
    disposers.push(() => window.clearInterval(autoTimer))

    // Wardrobe hover prefetch: warm the 2-slot LRU so the click swaps instantly.
    onEvent<{ formId: string }>('pet-prefetch-form', (payload) => {
      const r = rendererRef.current as unknown as { prefetchModel?: (id: string) => Promise<void> } | null
      if (rendererKindRef.current === 'sprite' && r?.prefetchModel && payload?.formId) {
        r.prefetchModel(payload.formId).catch(() => undefined)
      }
    })
      .then((fn) => {
        if (mountedRef.current) unlisteners.push(fn)
        else fn()
      })
      .catch(() => undefined)

    // Register listeners before bootstrap so no early event is missed.
    Promise.all(bindPromises)
      .then(() => init())
      .catch(() => undefined)

    return () => {
      mountedRef.current = false
      for (const fn of unlisteners) {
        try {
          fn()
        } catch {
          // ignore
        }
      }
      for (const fn of disposers) {
        try {
          fn()
        } catch {
          // ignore
        }
      }
      for (const timer of [singleTimerRef.current, exprTimerRef.current, rubIdleTimerRef.current, rubFadeTimerRef.current, wheelDebounceRef.current, focusDoneTimerRef.current]) {
        if (timer !== null) window.clearTimeout(timer)
      }
      try {
        rendererRef.current?.dispose()
      } catch {
        // ignore
      }
      rendererRef.current = null
      rendererExtrasRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ------------------------------------------------------------------ pointer handlers
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const l = layoutRef.current
    if (!l || l.paused || l.forceClickThrough || draggingRef.current) return
    const renderer = rendererRef.current
    if (!renderer) return
    const hit = renderer.hitTest(e.clientX, e.clientY)
    if (hit === 'none') return
    const now = performance.now()
    pressRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      hit,
      mode: 'none',
      startedAt: now,
    }
    rubRef.current = { lastX: e.clientX, lastDir: 0, travel: 0, reversals: 0, lastMoveAt: now, progress: 0 }
    if (singleTimerRef.current !== null) {
      window.clearTimeout(singleTimerRef.current)
      singleTimerRef.current = null
    }
    try {
      rootRef.current?.setPointerCapture(e.pointerId)
    } catch {
      // ignore
    }
    api.notifyPetClick().catch(() => undefined)
    resetAmbientTimers(now)
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const press = pressRef.current
    if (!press || press.pointerId !== e.pointerId) return
    if (press.mode === 'drag') return
    const now = performance.now()
    const dx = e.clientX - press.startX
    const dy = e.clientY - press.startY
    const dist = Math.hypot(dx, dy)
    if (press.mode === 'none') {
      if (dist <= 5) return
      if (press.hit === 'head' && Math.abs(dy) < 20) {
        press.mode = 'rub'
        rubRef.current.lastX = e.clientX
        rubRef.current.lastMoveAt = now
      } else {
        press.mode = 'drag'
        draggingRef.current = true
        pressRef.current = { ...press, mode: 'drag' }
        physicsRef.current.setDragging(true)
        hoverSinceRef.current = null
        if (dockHoverSentRef.current) {
          dockHoverSentRef.current = false
          emitEvent('pet-dock-hover', { visible: false }).catch(() => undefined)
        }
        api.startPetDrag().catch(() => undefined)
        return
      }
    }
    if (press.mode === 'rub') {
      const rub = rubRef.current
      const step = e.clientX - rub.lastX
      if (Math.abs(step) >= 2) {
        const dir = step > 0 ? 1 : -1
        rub.travel += Math.abs(step)
        if (rub.lastDir !== 0 && dir !== rub.lastDir) rub.reversals += 1
        rub.lastDir = dir
        rub.lastX = e.clientX
        rub.lastMoveAt = now
        rub.progress = Math.min(1, rub.travel / 150 + rub.reversals * 0.3)
        const strength = 0.25 + rub.progress * 0.75
        if (rub.progress >= 1) {
          rub.travel = 0
          rub.reversals = 0
          rub.progress = 0
          if (now - lastRubTriggerRef.current > 2200) {
            lastRubTriggerRef.current = now
            triggerHeadPat()
          } else {
            // Keep the blush glow continuous while the player keeps petting,
            // without restarting the action/voice line every 150px.
            rendererExtrasRef.current?.setEffect('blush', 1)
            rendererRef.current?.setExpression('blush')
          }
        } else {
          rendererExtrasRef.current?.setEffect('blush', strength)
          rendererRef.current?.setExpression('blush')
        }
        if (rubIdleTimerRef.current !== null) window.clearTimeout(rubIdleTimerRef.current)
        rubIdleTimerRef.current = window.setTimeout(() => {
          rubIdleTimerRef.current = null
          if (pressRef.current?.mode === 'rub') {
            rubRef.current.lastDir = 0
            rubRef.current.travel = 0
            rubRef.current.reversals = 0
            rubRef.current.progress = 0
            fadeRubBlush(900)
          }
        }, 650)
      }
    }
  }

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const press = pressRef.current
    if (!press || press.pointerId !== e.pointerId) return
    finishPress()
  }

  const onPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const press = pressRef.current
    if (!press || press.pointerId !== e.pointerId) return
    if (press.mode === 'drag') return
    pressRef.current = null
    resetRubState()
    if (press.mode === 'rub') fadeRubBlush(900)
  }

  const dimmed = Boolean(layout?.forceClickThrough) || (Boolean(layout?.fullscreenActive) && layout?.fullscreenMode === 'clickthrough')
  const containerStyle = { opacity: dimmed ? 0.45 : 1, transition: 'opacity 180ms ease' }

  return (
    <div
      ref={rootRef}
      className="pet-root window-root select-none"
      style={containerStyle}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={(e) => {
        const press = pressRef.current
        if (press && press.pointerId === e.pointerId && press.mode !== 'drag') {
          pressRef.current = null
          resetRubState()
        }
      }}
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      data-form={currentForm}
    >
      <div ref={containerRef} className="absolute inset-0" style={{ cursor: ready ? 'grab' : 'default' }} />
      <FocusRing focus={focus} />
      {!ready && !error && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <Loader2 size={18} className="spin text-accent/70" />
        </div>
      )}
      {error && (
        <div className="pointer-events-none absolute inset-x-2 bottom-3 rounded-xl bg-white/90 px-2 py-1.5 text-center text-[10px] leading-snug text-ink-soft shadow">
          {error}
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {settings ? `雪乃 · ${currentForm}` : ''}
      </span>
    </div>
  )
}
