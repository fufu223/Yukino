import { useEffect, useRef, useState } from 'react'
import {
  BookOpen,
  Heart,
  MessagesSquare,
  Settings as SettingsIcon,
  Shirt,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react'
import { ToastHost, pushToast } from '../../components/ToastHost'
import { api, EVENT, isTauri, onEventTyped, type EventPayloads } from '../../lib/tauri'
import type {
  AppSettings,
  FormChangedPayload,
  FocusState,
  PetLayoutState,
  RuntimeStatus,
  TtsStatus,
} from '../../lib/types'
import { ChatTab } from './ChatTab'
import { MemoriesTab } from './MemoriesTab'
import { RelationshipTab } from './RelationshipTab'
import { SettingsTab } from './SettingsTab'
import { WardrobeTab } from './WardrobeTab'

type TabId = 'wardrobe' | 'chat' | 'memories' | 'relationship' | 'settings'

const TABS: Array<{ id: TabId; label: string; icon: typeof Shirt; description: string }> = [
  { id: 'wardrobe', label: '衣橱', icon: Shirt, description: '10 套真实服装、自动换装与渲染模式' },
  { id: 'chat', label: '对话', icon: MessagesSquare, description: '完整对话记录，支持对话与日语翻译模式' },
  { id: 'memories', label: '记忆', icon: BookOpen, description: '长期记忆本，会随对话带入雪乃的上下文' },
  { id: 'relationship', label: '羁绊', icon: Heart, description: '四维关系分与陪伴事件记录' },
  { id: 'settings', label: '设置', icon: SettingsIcon, description: 'API、语音引擎、桌面行为与气泡显示' },
]

function isTab(value: string | null): value is TabId {
  return value === 'wardrobe' || value === 'chat' || value === 'memories' || value === 'relationship' || value === 'settings'
}

export function PanelWindow() {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const settingsRef = useRef<AppSettings | null>(null)
  const [runtime, setRuntime] = useState<RuntimeStatus | null>(null)
  const [tts, setTts] = useState<TtsStatus | null>(null)
  const [tab, setTab] = useState<TabId>('wardrobe')
  const [version, setVersion] = useState('2.0.0')
  const [relationshipVersion, setRelationshipVersion] = useState(0)
  const [booting, setBooting] = useState(true)
  const [bootError, setBootError] = useState<string | null>(null)

  const applySettings = (next: AppSettings) => {
    settingsRef.current = next
    setSettings(next)
  }

  const refreshRuntime = async () => {
    try {
      const status = await api.getRuntimeStatus()
      setRuntime(status)
      setTts(status.tts)
    } catch {
      // non-fatal
    }
  }

  useEffect(() => {
    if (!isTauri()) {
      setBootError('Tauri 桌面宿主未连接')
      setBooting(false)
      return () => undefined
    }
    let mounted = true
    const unlisteners: Array<() => void> = []
    const bind = <K extends keyof EventPayloads>(key: K, handler: (p: EventPayloads[K]) => void) => {
      onEventTyped(key, handler)
        .then((fn) => {
          if (mounted) unlisteners.push(fn)
          else fn()
        })
        .catch(() => undefined)
    }

    const init = async () => {
      try {
        const boot = await api.bootstrap()
        if (!mounted) return
        applySettings(boot.settings)
        setTts(boot.tts)
        setVersion(boot.version)
        setBooting(false)
        const pending = await api.takePanelTab()
        if (pending && isTab(pending)) setTab(pending)
        await refreshRuntime()
      } catch (err) {
        if (mounted) {
          setBootError(err instanceof Error ? err.message : String(err))
          setBooting(false)
        }
      }
    }

    bind(EVENT.settingsUpdated, (payload: AppSettings) => {
      const prev = settingsRef.current
      // Broadcast settings redact ApiKey; keep the panel's copy.
      const merged: AppSettings = { ...payload, ApiKey: prev?.ApiKey ?? '' }
      applySettings(merged)
    })
    bind(EVENT.panelTab, (payload: { tab: string }) => {
      if (isTab(payload.tab)) setTab(payload.tab)
    })
    bind(EVENT.formChanged, (payload: FormChangedPayload) => {
      const prev = settingsRef.current
      if (prev) applySettings({ ...prev, PetFormId: payload.formId, AutoSwitchForm: payload.autoSwitch })
    })
    bind(EVENT.ttsStatus, (payload: TtsStatus) => setTts(payload))
    bind(EVENT.focus, (payload: FocusState) => {
      if (payload.completed) setRelationshipVersion((v) => v + 1)
    })
    bind(EVENT.layout, (_payload: PetLayoutState) => undefined)

    init()
    return () => {
      mounted = false
      for (const fn of unlisteners) {
        try {
          fn()
        } catch {
          // ignore
        }
      }
    }
  }, [])

  const currentTab = TABS.find((t) => t.id === tab) ?? TABS[0]

  return (
    <div className="panel-shell flex h-full w-full overflow-hidden text-ink">
      {/* Sidebar */}
      <aside className="flex w-[212px] shrink-0 flex-col border-r border-black/[0.06] bg-white/55 px-3 pb-3 pt-5 backdrop-blur-xl">
        <div className="mb-5 flex items-center gap-2.5 px-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-white shadow-[0_6px_16px_rgba(41,91,107,0.28)]">
            <Sparkles size={18} />
          </span>
          <div className="min-w-0">
            <div className="font-display text-[19px] font-semibold leading-none tracking-wide text-ink">Yukino</div>
            <div className="mt-1 text-[10.5px] leading-tight text-muted">雪之下雪乃 · 桌面伴侣</div>
          </div>
        </div>

        <nav className="flex flex-1 flex-col gap-1" aria-label="主导航">
          {TABS.map((item) => {
            const Icon = item.icon
            const active = tab === item.id
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                className={`group flex h-10 items-center gap-2.5 rounded-xl px-3 text-left text-[13px] font-medium transition-all duration-150 ${
                  active
                    ? 'bg-white text-accent-strong shadow-[0_2px_8px_rgba(17,38,52,0.07)] ring-1 ring-accent/15'
                    : 'text-ink-soft hover:bg-white/70 hover:text-ink'
                }`}
                onClick={() => setTab(item.id)}
              >
                <Icon size={16} strokeWidth={active ? 2.2 : 1.9} className={active ? 'text-accent' : 'text-muted group-hover:text-ink-soft'} />
                {item.label}
                {item.id === 'relationship' && (
                  <span className="ml-auto h-1.5 w-1.5 rounded-full bg-blush/70" aria-hidden="true" />
                )}
              </button>
            )
          })}
        </nav>

        <div className="mt-4 space-y-2 rounded-xl border border-black/[0.05] bg-white/60 p-2.5 text-[10.5px] text-ink-soft">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-muted">
              <span className={`h-1.5 w-1.5 rounded-full ${settings?.ApiKey ? 'bg-ok' : 'bg-gold'}`} />
              API
            </span>
            <span className="truncate font-medium">{settings?.ApiKey ? '已配置' : '未配置'}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-muted">
              <Volume2 size={11} />
              语音
            </span>
            <span className="truncate font-medium">
              {settings && !settings.EnableVoice
                ? '已静音'
                : tts?.activeProvider === 'sovits'
                  ? 'GPT-SoVITS'
                  : tts?.activeProvider === 'edge'
                    ? 'Edge-TTS'
                    : '不可用'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-muted">
            <span>版本</span>
            <span className="tabular-nums">v{version}</span>
          </div>
        </div>
      </aside>

      {/* Main */}
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-black/[0.05] px-6 pb-3.5 pt-5">
          <div className="min-w-0">
            <h1 className="font-display text-[22px] font-semibold leading-tight tracking-wide text-ink">{currentTab.label}</h1>
            <p className="mt-0.5 text-[11.5px] text-muted">{currentTab.description}</p>
          </div>
          <button
            type="button"
            className="icon-btn h-8 w-8 rounded-xl border border-black/[0.06] bg-white/70"
            aria-label="隐藏面板"
            title="隐藏面板（Esc）"
            onClick={() => {
              api.hidePanel().catch(() => undefined)
            }}
          >
            <X size={15} />
          </button>
        </header>

        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {booting ? (
            <div className="flex h-full items-center justify-center text-[12.5px] text-muted">正在读取本地数据…</div>
          ) : bootError ? (
            <div className="panel-card mx-auto mt-10 max-w-md p-6 text-center">
              <div className="text-[14px] font-semibold text-ink">无法连接桌面宿主</div>
              <div className="mt-1 break-words text-[12px] text-muted">{bootError}</div>
            </div>
          ) : !settings ? (
            <div className="flex h-full items-center justify-center text-[12.5px] text-muted">加载设置中…</div>
          ) : (
            <>
              {tab === 'wardrobe' && (
                <WardrobeTab
                  settings={settings}
                  runtime={runtime}
                  onSettings={applySettings}
                  onRefreshRuntime={refreshRuntime}
                />
              )}
              {tab === 'chat' && <ChatTab />}
              {tab === 'memories' && <MemoriesTab />}
              {tab === 'relationship' && <RelationshipTab refreshKey={relationshipVersion} />}
              {tab === 'settings' && (
                <SettingsTab
                  settings={settings}
                  tts={tts}
                  runtime={runtime}
                  onSaved={(next) => {
                    applySettings(next)
                    refreshRuntime()
                  }}
                  onRefreshRuntime={refreshRuntime}
                  onTtsChange={setTts}
                  onToast={pushToast}
                />
              )}
            </>
          )}
        </div>
      </main>

      <ToastHost position="bottom-right" />
    </div>
  )
}
