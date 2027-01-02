import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { onEvent } from '../../lib/tauri'
import { initFurigana, plainRuby, toRuby } from '../../lib/furigana'
import {
  api,
  emitEvent,
  EVENT,
  isTauri,
  onEventTyped,
  type EventPayloads,
} from '../../lib/tauri'
import type {
  AiStreamPayload,
  AppSettings,
  BubbleShowPayload,
  CursorState,
  FocusState,
  PetLayoutState,
  PetFormId,
  RubySegment,
  SpeechFinishedPayload,
  SpeechLevelPayload,
  SpeechStartPayload,
} from '../../lib/types'
import { cycleMode, modeFromSettings, type BubbleDisplayMode } from '../../components/RubyText'
import { pushToast, ToastHost } from '../../components/ToastHost'
import { HoverDock } from './HoverDock'
import { SpeechBubble, type BubbleData } from './SpeechBubble'
import { WardrobeCard } from './WardrobeCard'

type DockAction = 'headpat' | 'focus' | 'wardrobe' | 'ask' | 'mute' | 'clickthrough'

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

export function OverlayWindow() {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const settingsRef = useRef<AppSettings | null>(null)
  const [layout, setLayout] = useState<PetLayoutState | null>(null)
  const layoutRef = useRef<PetLayoutState | null>(null)
  const [bubble, setBubble] = useState<BubbleData | null>(null)
  const bubbleRef = useRef<BubbleData | null>(null)
  const [bubbleSize, setBubbleSize] = useState({ w: 240, h: 96 })
  const bubbleElRef = useRef<HTMLDivElement | null>(null)
  const [dockVisible, setDockVisible] = useState(false)
  const dockVisibleRef = useRef(false)
  const [dockSize, setDockSize] = useState({ w: 252, h: 44 })
  const dockElRef = useRef<HTMLDivElement | null>(null)
  const [card, setCard] = useState<'none' | 'wardrobe'>('none')
  const cardRef = useRef<'none' | 'wardrobe'>('none')
  const [cardSize, setCardSize] = useState({ w: 372, h: 340 })
  const cardElRef = useRef<HTMLDivElement | null>(null)
  const [focus, setFocus] = useState<FocusState | null>(null)
  const [rms, setRms] = useState(0)
  const [copied, setCopied] = useState(false)
  const [furiganaReady, setFuriganaReady] = useState(false)

  const cursorRef = useRef<CursorState | null>(null)
  const overlayInteractiveRef = useRef(false)
  const petHoverRef = useRef(false)
  const hideTimerRef = useRef<number | null>(null)
  const dockHideTimerRef = useRef<number | null>(null)
  const copyTimerRef = useRef<number | null>(null)
  const mountedRef = useRef(true)

  const updateBubble = (next: BubbleData | null) => {
    bubbleRef.current = next
    setBubble(next)
  }
  const setDock = (visible: boolean) => {
    dockVisibleRef.current = visible
    setDockVisible(visible)
  }
  const setCardState = (next: 'none' | 'wardrobe') => {
    cardRef.current = next
    setCard(next)
  }

  const clearBubbleTimer = () => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current)
      hideTimerRef.current = null
    }
  }
  const scheduleBubbleHide = (ms: number) => {
    clearBubbleTimer()
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null
      updateBubble(null)
      setRms(0)
    }, Math.max(400, ms))
  }
  const clearDockTimer = () => {
    if (dockHideTimerRef.current !== null) {
      window.clearTimeout(dockHideTimerRef.current)
      dockHideTimerRef.current = null
    }
  }
  const hideDock = () => {
    clearDockTimer()
    petHoverRef.current = false
    setDock(false)
  }
  const scheduleDockHide = (ms = 260) => {
    clearDockTimer()
    dockHideTimerRef.current = window.setTimeout(() => {
      dockHideTimerRef.current = null
      if (!petHoverRef.current) {
        const cur = cursorRef.current
        const el = dockElRef.current
        if (cur && el) {
          const r = el.getBoundingClientRect()
          const inside = cur.overlayX >= r.left && cur.overlayX <= r.right && cur.overlayY >= r.top && cur.overlayY <= r.bottom
          if (inside) return
        }
        setDock(false)
      }
    }, ms)
  }

  // ---- derived ruby for the active bubble ----
  const computedRuby: RubySegment[] = useMemo(() => {
    if (!bubble) return []
    if (bubble.kind === 'line' && bubble.ruby.length > 0) return bubble.ruby
    if (bubble.streaming) return plainRuby(bubble.text)
    if (furiganaReady && bubble.text) return toRuby(bubble.text)
    return plainRuby(bubble.text)
  }, [bubble, furiganaReady])

  const renderBubble: BubbleData | null = bubble ? { ...bubble, ruby: computedRuby } : null
  const displayMode: BubbleDisplayMode = settings ? modeFromSettings(settings.ShowFurigana, settings.BilingualBubble) : 'ruby'
  const showFurigana = displayMode !== 'jp'

  // ---- listeners + bootstrap ----
  useEffect(() => {
    mountedRef.current = true
    const unlisteners: Array<() => void> = []
    if (!isTauri()) return () => undefined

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
        setFocus(boot.focus)
      } catch (err) {
        console.warn('[overlay] bootstrap failed', err)
      }
      initFurigana()
        .then((ready) => {
          if (mountedRef.current) setFuriganaReady(ready)
        })
        .catch(() => undefined)
    }

    bind(EVENT.layout, (payload: PetLayoutState) => {
      layoutRef.current = payload
      setLayout(payload)
      if (payload.paused || payload.forceClickThrough) {
        hideDock()
        setCardState('none')
      }
    })

    bind(EVENT.settingsUpdated, (payload: AppSettings) => {
      settingsRef.current = payload
      setSettings(payload)
    })

    bind(EVENT.cursor, (payload: CursorState) => {
      cursorRef.current = payload
      const l = layoutRef.current
      const blocked = Boolean(l?.paused) || Boolean(l?.forceClickThrough)
      let interactive = false
      if (!blocked) {
        const el = document.elementFromPoint(payload.overlayX, payload.overlayY) as HTMLElement | null
        interactive = Boolean(el?.closest('[data-interactive]'))
      }
      if (interactive !== overlayInteractiveRef.current) {
        overlayInteractiveRef.current = interactive
        api.setOverlayInteractive(interactive).catch(() => undefined)
      }
      if (dockVisibleRef.current) {
        const el = dockElRef.current
        if (el) {
          const r = el.getBoundingClientRect()
          const inside = payload.overlayX >= r.left && payload.overlayX <= r.right && payload.overlayY >= r.top && payload.overlayY <= r.bottom
          if (inside) clearDockTimer()
          else if (!petHoverRef.current) scheduleDockHide(240)
        }
      }
    })

    bind(EVENT.bubbleShow, (payload: BubbleShowPayload) => {
      const line = payload.line
      const silent = Boolean(payload.silent) || settingsRef.current?.EnableVoice === false
      const duration = payload.durationMs ?? line.durationMs ?? 3000
      clearBubbleTimer()
      updateBubble({
        kind: 'line',
        text: line.jp,
        ruby: line.ruby ?? [],
        cn: line.cn ?? '',
        source: 'pet',
        speechId: payload.speechId,
        streaming: false,
        speaking: !silent,
        silent,
        provider: payload.provider,
      })
      setRms(0)
      hideDock()
      scheduleBubbleHide(duration + (silent ? 700 : 1800))
    })

    bind(EVENT.aiStream, (payload: AiStreamPayload) => {
      if (payload.surface !== 'bubble') return
      const current = bubbleRef.current
      if (payload.kind === 'start') {
        clearBubbleTimer()
        updateBubble({
          kind: 'ai',
          text: '',
          ruby: [],
          cn: '',
          source: payload.mode === 'translate' ? 'translate' : 'tts',
          requestId: payload.requestId,
          mode: payload.mode,
          streaming: true,
          speaking: false,
          silent: !payload.speak,
        })
        setRms(0)
        hideDock()
        return
      }
      if (!current || current.requestId !== payload.requestId) return
      if (payload.kind === 'token') {
        const token = payload.token ?? ''
        if (!token) return
        clearBubbleTimer()
        updateBubble({ ...current, text: current.text + token, streaming: true, stopped: false, error: undefined })
      } else if (payload.kind === 'done') {
        updateBubble({
          ...current,
          text: payload.text ?? current.text,
          streaming: false,
          speaking: payload.speak,
          silent: !payload.speak,
        })
        scheduleBubbleHide(payload.mode === 'translate' ? 45_000 : 15_000)
      } else if (payload.kind === 'stopped') {
        updateBubble({
          ...current,
          text: payload.text ?? current.text,
          streaming: false,
          speaking: false,
          stopped: true,
        })
        setRms(0)
        scheduleBubbleHide(20_000)
      } else if (payload.kind === 'error') {
        updateBubble({
          ...current,
          text: payload.text ?? current.text,
          streaming: false,
          speaking: false,
          error: payload.error ?? '请求失败',
        })
        setRms(0)
        scheduleBubbleHide(20_000)
      }
    })

    bind(EVENT.speechStart, (payload: SpeechStartPayload) => {
      const cur = bubbleRef.current
      if (!cur) return
      const matches = payload.id === cur.requestId || (cur.speechId !== undefined && payload.id === cur.speechId)
      if (!matches) return
      if (cur.silent && payload.silent) return
      clearBubbleTimer()
      updateBubble({ ...cur, speaking: !payload.silent, silent: Boolean(payload.silent) })
    })

    bind(EVENT.speechFinished, (payload: SpeechFinishedPayload) => {
      const cur = bubbleRef.current
      if (!cur) return
      if (cur.kind === 'line' && cur.speechId && payload.id === cur.speechId) {
        scheduleBubbleHide(1200)
        return
      }
      if (cur.kind === 'ai' && cur.requestId === payload.id) {
        setRms(0)
        const next = { ...cur, speaking: false }
        updateBubble(next)
        if (!next.streaming) {
          const delay = next.mode === 'translate' ? 25_000 : 9_000
          scheduleBubbleHide(delay)
        }
      }
    })

    bind(EVENT.speechLevel, (payload: SpeechLevelPayload) => {
      if (!bubbleRef.current) return
      setRms(payload.active ? payload.rms : 0)
    })

    bind(EVENT.focus, (payload: FocusState) => {
      setFocus(payload)
    })

    bind(EVENT.overlayCard, (payload: { card: 'none' | 'wardrobe' }) => {
      setCardState(payload.card === 'wardrobe' ? 'wardrobe' : 'none')
      if (payload.card === 'wardrobe') hideDock()
    })

    bind(EVENT.forceClickThrough, () => {
      hideDock()
      setCardState('none')
    })

    const hoverUnlisten = onEvent<{ visible: boolean }>('pet-dock-hover', (payload) => {
      const l = layoutRef.current
      if (payload.visible) {
        if (l?.paused || l?.forceClickThrough || cardRef.current === 'wardrobe') return
        petHoverRef.current = true
        clearDockTimer()
        setDock(true)
      } else {
        petHoverRef.current = false
        if (dockVisibleRef.current) scheduleDockHide(280)
      }
    })
    hoverUnlisten
      .then((fn) => {
        if (mountedRef.current) unlisteners.push(fn)
        else fn()
      })
      .catch(() => undefined)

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
      clearBubbleTimer()
      clearDockTimer()
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ---- measure bubble / dock / card ----
  const bubbleOpen = bubble !== null
  useEffect(() => {
    const el = bubbleElRef.current
    if (!el || !bubbleOpen) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) setBubbleSize({ w: Math.ceil(r.width), h: Math.ceil(r.height) })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [bubbleOpen])

  useEffect(() => {
    const el = dockElRef.current
    if (!el || !dockVisible) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      if (r.width > 0) setDockSize({ w: Math.ceil(r.width), h: Math.ceil(r.height) })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [dockVisible])

  useEffect(() => {
    const el = cardElRef.current
    if (!el || card === 'none') return
    const measure = () => {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) setCardSize({ w: Math.ceil(r.width), h: Math.ceil(r.height) })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [card])

  // ---- actions ----
  const handleCycleMode = () => {
    const next = cycleMode(displayMode)
    api
      .patchSettings({ ShowFurigana: next !== 'jp', BilingualBubble: next === 'bilingual' })
      .then((s) => {
        settingsRef.current = s
        setSettings(s)
      })
      .catch((err) => pushToast('error', `切换显示模式失败：${String(err)}`))
  }

  const handleCopy = () => {
    const cur = bubbleRef.current
    if (!cur || !cur.text) return
    api
      .writeClipboard(cur.text)
      .then(() => {
        setCopied(true)
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null
          setCopied(false)
        }, 1500)
        pushToast('success', cur.mode === 'translate' ? '已复制日语译文' : '已复制文本')
      })
      .catch((err) => pushToast('error', `复制失败：${String(err)}`))
  }

  const handleStop = () => {
    const cur = bubbleRef.current
    if (!cur) return
    if (cur.requestId) api.aiStop(cur.requestId).catch(() => undefined)
    else api.stopSpeech().catch(() => undefined)
    updateBubble({ ...cur, speaking: false })
    setRms(0)
  }

  const handleReplay = () => {
    const cur = bubbleRef.current
    if (!cur || !cur.text.trim()) return
    const source = cur.mode === 'translate' ? 'translate' : 'tts'
    api.speakText(cur.text, source, cur.requestId ?? undefined).catch((err) => {
      pushToast('error', `朗读失败：${String(err)}`)
    })
  }

  const handleClose = () => {
    const cur = bubbleRef.current
    if (cur) {
      if (cur.requestId) api.aiStop(cur.requestId).catch(() => undefined)
      else api.stopSpeech().catch(() => undefined)
    }
    clearBubbleTimer()
    updateBubble(null)
    setRms(0)
  }

  const handleDockAction = (action: DockAction) => {
    if (action === 'wardrobe') {
      setCardState('wardrobe')
      hideDock()
      api.dockAction({ action: 'wardrobe' }).catch(() => undefined)
      return
    }
    hideDock()
    if (action === 'ask') {
      api.dockAction({ action: 'ask' }).catch(() => undefined)
      return
    }
    api.dockAction({ action }).catch(() => undefined)
  }

  const handleSelectForm = (formId: PetFormId) => {
    setCardState('none')
    hideDock()
    api.setFormSelection(formId, false, true).catch((err) => pushToast('error', `换装失败：${String(err)}`))
  }

  const handleToggleAuto = (enabled: boolean) => {
    const current = settingsRef.current?.PetFormId ?? 'default'
    setCardState('none')
    hideDock()
    api
      .setFormSelection(current, enabled, enabled)
      .then((s) => {
        settingsRef.current = s
        setSettings(s)
        pushToast('info', enabled ? '已开启按季节与双休日自动换装' : '已关闭自动换装')
      })
      .catch((err) => pushToast('error', `自动换装设置失败：${String(err)}`))
  }

  const handleSetRenderer = (mode: 'sprite' | 'live2d' | 'vrm') => {
    const s = settingsRef.current
    if (!s) return
    if (mode === 'vrm' && !s.VrmModelPath.trim()) {
      pushToast('warning', '请先在设置面板中导入 VRM 模型文件，再切换到 VRM 模式。')
      return
    }
    if (mode === 'live2d' && !s.Live2DModelPath.trim()) {
      pushToast('warning', '请先在设置面板中导入 Live2D 模型目录，再切换到 Live2D 模式。')
      return
    }
    api
      .patchSettings({ RendererMode: mode })
      .then((next) => {
        settingsRef.current = next
        setSettings(next)
        pushToast('info', mode === 'sprite' ? '已切换为 10 套立绘模式' : `已切换为 ${mode === 'vrm' ? 'VRM' : 'Live2D'} 渲染模式`)
      })
      .catch((err) => pushToast('error', `切换渲染模式失败：${String(err)}`))
  }

  // ---- positioning ----
  if (!layout) {
    return (
      <div className="overlay-root window-root">
        <ToastHost position="bottom-center" />
      </div>
    )
  }
  const W = layout.overlay.logicalWidth
  const H = layout.overlay.logicalHeight
  const anchor = layout.overlay
  const anchorCenterX = anchor.anchorX + anchor.anchorWidth / 2
  const dimmed = layout.forceClickThrough || (layout.fullscreenActive && layout.fullscreenMode === 'clickthrough')

  let bubbleStyle: CSSProperties | null = null
  let pointerStyle: CSSProperties | null = null
  let pointerPlacement: 'above' | 'below' = 'above'
  if (renderBubble) {
    const bw = bubbleSize.w
    const bh = bubbleSize.h
    const gap = 14
    const roomAbove = anchor.anchorY >= bh + gap + 6
    const roomBelow = H - (anchor.anchorY + anchor.anchorHeight) >= bh + gap + 6
    pointerPlacement = roomAbove || !roomBelow ? 'above' : 'below'
    const rawTop = pointerPlacement === 'above' ? anchor.anchorY - bh - gap : anchor.anchorY + anchor.anchorHeight + gap
    const top = clamp(rawTop, 6, Math.max(6, H - bh - 6))
    const left = clamp(anchorCenterX - bw / 2, 6, Math.max(6, W - bw - 6))
    bubbleStyle = { position: 'absolute', left, top, width: bw }
    const triX = clamp(anchorCenterX - left - 5, 16, Math.max(16, bw - 26))
    pointerStyle = {
      left: triX,
      ...(pointerPlacement === 'above'
        ? { bottom: -5, borderTop: 'none', borderLeft: 'none' }
        : { top: -5, borderBottom: 'none', borderRight: 'none' }),
    }
  }

  let dockStyle: CSSProperties | null = null
  if (dockVisible && !dimmed && card === 'none') {
    const dw = dockSize.w
    const dh = dockSize.h
    const gap = 10
    const roomBelow = H - (anchor.anchorY + anchor.anchorHeight) >= dh + gap + 4
    const top = clamp(roomBelow ? anchor.anchorY + anchor.anchorHeight + gap : anchor.anchorY - dh - gap, 6, Math.max(6, H - dh - 6))
    const left = clamp(anchorCenterX - dw / 2, 6, Math.max(6, W - dw - 6))
    dockStyle = { position: 'absolute', left, top }
  }

  let cardStyle: CSSProperties | null = null
  if (card === 'wardrobe' && !dimmed) {
    const cw = cardSize.w
    const ch = cardSize.h
    const gap = 10
    const roomAbove = anchor.anchorY >= ch + gap + 6
    const roomBelow = H - (anchor.anchorY + anchor.anchorHeight) >= ch + gap + 6
    let top: number
    if (roomAbove) top = anchor.anchorY - ch - gap
    else if (roomBelow) top = anchor.anchorY + anchor.anchorHeight + gap
    else top = clamp(anchor.anchorY - ch / 2, 6, Math.max(6, H - ch - 6))
    const left = clamp(anchorCenterX - cw / 2, 6, Math.max(6, W - cw - 6))
    cardStyle = { position: 'absolute', left, top }
  }

  return (
    <div
      className="overlay-root window-root"
      style={{ opacity: dimmed ? 0.45 : 1, transition: 'opacity 180ms ease' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {renderBubble && bubbleStyle && pointerStyle && (
        <div style={bubbleStyle} className="pointer-events-none">
          <div
            className="pointer-events-none absolute z-0 h-2.5 w-2.5 rotate-45 border border-accent/15 bg-[rgba(251,253,255,0.92)]"
            style={pointerStyle}
          />
          <div className="relative z-10">
            <SpeechBubble
              data={renderBubble}
              displayMode={displayMode}
              showFurigana={showFurigana}
              copied={copied}
              rms={rms}
              innerRef={bubbleElRef}
              onCycleMode={handleCycleMode}
              onCopy={handleCopy}
              onStop={handleStop}
              onReplay={handleReplay}
              onClose={handleClose}
            />
          </div>
        </div>
      )}

      {dockStyle && (
        <div ref={dockElRef} style={dockStyle} className="pointer-events-none">
          <HoverDock
            voiceEnabled={settings?.EnableVoice ?? true}
            focusActive={Boolean(focus?.active)}
            onAction={handleDockAction}
          />
        </div>
      )}

      {cardStyle && (
        <div ref={cardElRef} style={cardStyle} className="pointer-events-none">
          {settings && (
            <WardrobeCard
              settings={settings}
              onSelectForm={handleSelectForm}
              onHoverForm={(formId) => {
                emitEvent('pet-prefetch-form', { formId }).catch(() => undefined)
              }}
              onToggleAuto={handleToggleAuto}
              onSetRenderer={handleSetRenderer}
              onClose={() => {
                setCardState('none')
                api.setOverlayCard('none').catch(() => undefined)
              }}
            />
          )}
        </div>
      )}

      <div data-interactive="true">
        <ToastHost position="bottom-center" />
      </div>
      <span className="sr-only" aria-live="polite">
        {renderBubble?.text ?? ''}
      </span>
    </div>
  )
}
