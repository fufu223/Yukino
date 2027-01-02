import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  KeyRound,
  Languages,
  MonitorSmartphone,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Volume2,
  Waves,
} from 'lucide-react'
import { Slider } from '../../components/Slider'
import { Toggle } from '../../components/Toggle'
import { api } from '../../lib/tauri'
import type { AppSettings, RuntimeStatus, TtsStatus } from '../../lib/types'

interface SettingsTabProps {
  settings: AppSettings
  tts: TtsStatus | null
  runtime: RuntimeStatus | null
  onSaved: (next: AppSettings) => void
  onRefreshRuntime: () => void
  onTtsChange: (next: TtsStatus) => void
  onToast: (kind: 'info' | 'success' | 'warning' | 'error', message: string) => void
}

interface Draft {
  BaseUrl: string
  Model: string
  Temperature: number
  MaxTokens: number
  ContextMessages: number
  EnableStreaming: boolean
  TranslatorMode: boolean
  EnableVoice: boolean
  TtsProvider: 'auto' | 'edge' | 'sovits'
  VoiceBaseUrl: string
  VoicePythonPath: string
  VoiceServerDir: string
  VoiceVolume: number
  FullscreenPolicy: 'hide' | 'clickthrough' | 'off'
  ClickThrough: boolean
  AutoStart: boolean
  EnableAmbientContext: boolean
  PetScale: number
  ShowFurigana: boolean
  BilingualBubble: boolean
}

function fromSettings(s: AppSettings): Draft {
  return {
    BaseUrl: s.BaseUrl ?? '',
    Model: s.Model ?? '',
    Temperature: Number.isFinite(s.Temperature) ? s.Temperature : 0.3,
    MaxTokens: s.MaxTokens,
    ContextMessages: s.ContextMessages,
    EnableStreaming: s.EnableStreaming,
    TranslatorMode: s.TranslatorMode,
    EnableVoice: s.EnableVoice,
    TtsProvider: s.TtsProvider === 'edge' || s.TtsProvider === 'sovits' ? s.TtsProvider : 'auto',
    VoiceBaseUrl: s.VoiceBaseUrl ?? '',
    VoicePythonPath: s.VoicePythonPath ?? '',
    VoiceServerDir: s.VoiceServerDir ?? '',
    VoiceVolume: Number.isFinite(s.VoiceVolume) ? s.VoiceVolume : 0.78,
    FullscreenPolicy: s.FullscreenPolicy === 'clickthrough' || s.FullscreenPolicy === 'off' ? s.FullscreenPolicy : 'hide',
    ClickThrough: Boolean(s.ClickThrough),
    AutoStart: Boolean(s.AutoStart),
    EnableAmbientContext: Boolean(s.EnableAmbientContext),
    PetScale: Number.isFinite(s.PetScale) ? s.PetScale : 1,
    ShowFurigana: Boolean(s.ShowFurigana),
    BilingualBubble: Boolean(s.BilingualBubble),
  }
}

const TTS_OPTIONS: Array<{ id: Draft['TtsProvider']; label: string; desc: string }> = [
  { id: 'auto', label: '自动', desc: '优先本地 SoVITS，失败回退 Edge-TTS' },
  { id: 'edge', label: 'Edge-TTS', desc: '开箱即用 · ja-JP-NanamiNeural' },
  { id: 'sovits', label: 'GPT-SoVITS', desc: '本地 127.0.0.1:9880 高保真' },
]

const FULLSCREEN_OPTIONS: Array<{ id: Draft['FullscreenPolicy']; label: string; desc: string }> = [
  { id: 'hide', label: '淡出隐藏', desc: '全屏视频 / 游戏 / 演示时自动隐藏，退出后恢复' },
  { id: 'clickthrough', label: '半透明穿透', desc: '保留 0.45 透明度的桌宠但不拦截任何鼠标事件' },
  { id: 'off', label: '关闭', desc: '全屏时保持显示（锁屏仍会暂停省电）' },
]

function SectionCard({
  icon,
  title,
  subtitle,
  children,
}: {
  icon: ReactNode
  title: string
  subtitle: string
  children: ReactNode
}) {
  return (
    <section className="panel-card p-4">
      <div className="mb-3 flex items-start gap-2.5">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent-strong">{icon}</span>
        <div>
          <h2 className="text-[13.5px] font-semibold text-ink">{title}</h2>
          <p className="mt-0.5 text-[11px] text-muted">{subtitle}</p>
        </div>
      </div>
      {children}
    </section>
  )
}

export function SettingsTab({ settings, tts, runtime, onSaved, onRefreshRuntime, onTtsChange, onToast }: SettingsTabProps) {
  const savedDraft = useMemo(() => fromSettings(settings), [settings])
  const [draft, setDraft] = useState<Draft>(() => fromSettings(settings))
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [apiKeyDirty, setApiKeyDirty] = useState(false)
  const [showKey, setShowKey] = useState(false)
  const [confirmClearKey, setConfirmClearKey] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [refreshingTts, setRefreshingTts] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)

  const dirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(savedDraft) || (apiKeyDirty && apiKeyInput.trim().length > 0),
    [draft, savedDraft, apiKeyDirty, apiKeyInput],
  )
  const dirtyRef = useRef(false)
  dirtyRef.current = dirty
  useEffect(() => {
    if (!dirtyRef.current) {
      setDraft(fromSettings(settings))
      setFormError(null)
    }
  }, [settings])

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }))
  }

  const buildPatch = (): { patch: Record<string, unknown>; error: string | null } => {
    const base = draft.BaseUrl.trim()
    if (!/^https?:\/\/.+/i.test(base)) return { patch: {}, error: 'BaseUrl 需要以 http:// 或 https:// 开头。' }
    if (!draft.Model.trim()) return { patch: {}, error: '请填写模型名称。' }
    if (!Number.isFinite(draft.Temperature) || draft.Temperature < 0 || draft.Temperature > 2) {
      return { patch: {}, error: 'Temperature 需要在 0 到 2 之间。' }
    }
    if (!Number.isInteger(draft.MaxTokens) || draft.MaxTokens < 1 || draft.MaxTokens > 8192) {
      return { patch: {}, error: 'MaxTokens 需要是 1–8192 的整数。' }
    }
    if (!Number.isInteger(draft.ContextMessages) || draft.ContextMessages < 1 || draft.ContextMessages > 200) {
      return { patch: {}, error: '上下文消息数需要是 1–200 的整数。' }
    }
    if (!Number.isFinite(draft.PetScale) || draft.PetScale < 0.75 || draft.PetScale > 2) {
      return { patch: {}, error: '桌宠缩放需要在 75%–200% 之间。' }
    }
    if (!Number.isFinite(draft.VoiceVolume) || draft.VoiceVolume < 0 || draft.VoiceVolume > 1) {
      return { patch: {}, error: '语音音量需要在 0–100% 之间。' }
    }
    const key = apiKeyInput.trim()
    if (apiKeyDirty && key && !/^[\x20-\x7E]+$/.test(key)) {
      return { patch: {}, error: 'API Key 只能包含可打印 ASCII 字符，请切换英文输入法后重新粘贴。' }
    }
    const patch: Record<string, unknown> = {}
    const keys: Array<keyof Draft> = [
      'BaseUrl', 'Model', 'Temperature', 'MaxTokens', 'ContextMessages', 'EnableStreaming', 'TranslatorMode',
      'EnableVoice', 'TtsProvider', 'VoiceBaseUrl', 'VoicePythonPath', 'VoiceServerDir', 'VoiceVolume',
      'FullscreenPolicy', 'ClickThrough', 'AutoStart', 'EnableAmbientContext', 'PetScale', 'ShowFurigana', 'BilingualBubble',
    ]
    for (const key of keys) {
      if (draft[key] !== savedDraft[key]) {
        patch[key] = typeof draft[key] === 'string' ? String(draft[key]).trim() : draft[key]
      }
    }
    if (apiKeyDirty && key) patch.ApiKey = key
    return { patch, error: null }
  }

  const save = async () => {
    const { patch, error } = buildPatch()
    if (error) {
      setFormError(error)
      onToast('error', error)
      return
    }
    if (Object.keys(patch).length === 0) {
      onToast('info', '没有需要保存的更改。')
      return
    }
    setSaving(true)
    setFormError(null)
    try {
      const next = await api.patchSettings(patch)
      setDraft(fromSettings(next))
      setApiKeyInput('')
      setApiKeyDirty(false)
      setConfirmClearKey(false)
      onSaved(next)
      onToast('success', '设置已保存')
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setFormError(message)
      onToast('error', `保存失败：${message}`)
    } finally {
      setSaving(false)
    }
  }

  const reset = () => {
    setDraft(fromSettings(settings))
    setApiKeyInput('')
    setApiKeyDirty(false)
    setFormError(null)
    setConfirmClearKey(false)
  }

  const clearKey = async () => {
    try {
      const next = await api.patchSettings({ __clearApiKey: true })
      setConfirmClearKey(false)
      setApiKeyInput('')
      setApiKeyDirty(false)
      onSaved(next)
      onToast('success', '已清除已保存的 API Key')
    } catch (err) {
      onToast('error', `清除 API Key 失败：${String(err)}`)
    }
  }

  const testConnection = async () => {
    if (apiKeyDirty && apiKeyInput.trim()) {
      onToast('info', '请先保存新的 API Key，再测试连接。')
      return
    }
    if (!settings.ApiKey) {
      onToast('warning', '尚未配置 API Key，请先填写并保存。')
      return
    }
    setTesting(true)
    try {
      const message = await api.aiWarmup()
      onToast('success', message || '连接正常')
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setTesting(false)
    }
  }

  const refreshTts = async () => {
    setRefreshingTts(true)
    try {
      const status = await api.ttsStatus()
      onTtsChange(status)
      onRefreshRuntime()
    } catch (err) {
      onToast('error', `刷新语音状态失败：${String(err)}`)
    } finally {
      setRefreshingTts(false)
    }
  }

  const prewarm = () => {
    api
      .ttsPrewarmForms(settings.PetFormId)
      .then(() => onToast('info', '已在后台预合成当前形态专属语音（3 句）。'))
      .catch((err) => onToast('error', `预合成失败：${String(err)}`))
  }

  const switchRenderer = async (mode: 'sprite' | 'live2d' | 'vrm') => {
    if (mode === settings.RendererMode) return
    if (mode === 'vrm' && !settings.VrmModelPath.trim()) {
      onToast('warning', '尚未导入 VRM 模型，请先在「衣橱」中选择 .vrm 文件。')
      return
    }
    if (mode === 'live2d' && !settings.Live2DModelPath.trim()) {
      onToast('warning', '尚未导入 Live2D 模型，请先在「衣橱」中导入模型目录。')
      return
    }
    try {
      const next = await api.patchSettings({ RendererMode: mode })
      onSaved(next)
      onToast('success', `已切换为 ${mode === 'sprite' ? '10 套立绘' : mode === 'vrm' ? 'VRM 3D' : 'Live2D'} 模式`)
    } catch (err) {
      onToast('error', `切换渲染模式失败：${String(err)}`)
    }
  }

  const activeTtsLabel =
    tts?.activeProvider === 'sovits' ? 'GPT-SoVITS 已就绪' : tts?.activeProvider === 'edge' ? 'Edge-TTS 可用' : '语音引擎不可用'

  return (
    <div className="space-y-4 pb-2">
      <SectionCard
        icon={<KeyRound size={15} />}
        title="API 连接"
        subtitle="OpenAI 兼容接口（OpenRouter 等）。Key 使用 Windows DPAPI 当前用户加密保存，日志不会输出明文。"
      >
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="set-base-url" className="mb-1 block text-[11px] font-medium text-ink-soft">
              BaseUrl
            </label>
            <input
              id="set-base-url"
              className="field"
              value={draft.BaseUrl}
              spellCheck={false}
              placeholder="https://openrouter.ai/api/v1"
              onChange={(e) => set('BaseUrl', e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="set-model" className="mb-1 block text-[11px] font-medium text-ink-soft">
              模型
            </label>
            <input
              id="set-model"
              className="field"
              value={draft.Model}
              spellCheck={false}
              placeholder="baidu/ernie-5.5-flash-preview:free"
              onChange={(e) => set('Model', e.target.value)}
            />
          </div>
          <div className="col-span-2">
            <div className="mb-1 flex items-center justify-between">
              <label htmlFor="set-api-key" className="text-[11px] font-medium text-ink-soft">
                API Key
              </label>
              <span className="flex items-center gap-1.5 text-[10px] text-muted">
                {settings.ApiKey ? (
                  <>
                    <CheckCircle2 size={11} className="text-ok" />
                    已保存（{settings.ApiKey.length} 字符）
                  </>
                ) : (
                  '未配置'
                )}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <input
                  id="set-api-key"
                  className="field pr-10"
                  type={showKey ? 'text' : 'password'}
                  value={apiKeyInput}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={settings.ApiKey ? '已保存，留空保持不变；输入新值可替换' : '粘贴 API Key'}
                  onChange={(e) => {
                    setApiKeyInput(e.target.value)
                    setApiKeyDirty(true)
                  }}
                />
                <button
                  type="button"
                  className="icon-btn absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2 rounded-lg"
                  title={showKey ? '隐藏 Key' : '显示输入内容'}
                  aria-label={showKey ? '隐藏 Key' : '显示输入内容'}
                  onClick={() => setShowKey((v) => !v)}
                >
                  {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
              <button
                type="button"
                className="btn btn-ghost h-9 shrink-0"
                disabled={testing}
                onClick={testConnection}
              >
                {testing ? <RefreshCw size={13} className="spin" /> : <Waves size={13} />}
                {testing ? '测试中…' : '测试连接'}
              </button>
              {settings.ApiKey && !confirmClearKey && (
                <button type="button" className="btn btn-quiet h-9 shrink-0 text-[12px] text-danger" onClick={() => setConfirmClearKey(true)}>
                  清除
                </button>
              )}
            </div>
            {confirmClearKey && (
              <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-danger/20 bg-[#fff8f8] px-2.5 py-2 text-[11px] text-[#7d2f36]">
                <span>确认清除已保存的 API Key？清除后将无法发起对话与翻译。</span>
                <div className="flex shrink-0 gap-1">
                  <button type="button" className="btn btn-danger h-7 px-2 text-[11px]" onClick={clearKey}>
                    确认清除
                  </button>
                  <button type="button" className="btn btn-ghost h-7 px-2 text-[11px]" onClick={() => setConfirmClearKey(false)}>
                    取消
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-3">
          <div className="col-span-1">
            <Slider
              label="Temperature"
              value={draft.Temperature}
              min={0}
              max={2}
              step={0.05}
              onChange={(v) => set('Temperature', v)}
              format={(v) => v.toFixed(2)}
            />
          </div>
          <div>
            <label htmlFor="set-max-tokens" className="mb-1 block text-[11px] font-medium text-ink-soft">
              MaxTokens
            </label>
            <input
              id="set-max-tokens"
              type="number"
              className="field"
              min={1}
              max={8192}
              value={Number.isFinite(draft.MaxTokens) ? draft.MaxTokens : ''}
              onChange={(e) => set('MaxTokens', e.target.value === '' ? Number.NaN : Number(e.target.value))}
            />
          </div>
          <div>
            <label htmlFor="set-context" className="mb-1 block text-[11px] font-medium text-ink-soft">
              上下文消息数
            </label>
            <input
              id="set-context"
              type="number"
              className="field"
              min={1}
              max={200}
              value={Number.isFinite(draft.ContextMessages) ? draft.ContextMessages : ''}
              onChange={(e) => set('ContextMessages', e.target.value === '' ? Number.NaN : Number(e.target.value))}
            />
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.06] bg-white/65 px-3 py-2.5">
            <div>
              <div className="text-[12px] font-medium text-ink">流式输出</div>
              <div className="text-[10.5px] text-muted">逐字返回并即时分句朗读，首音更快</div>
            </div>
            <Toggle checked={draft.EnableStreaming} onChange={(v) => set('EnableStreaming', v)} label="流式输出" />
          </div>
          <div className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.06] bg-white/65 px-3 py-2.5">
            <div>
              <div className="text-[12px] font-medium text-ink">翻译模式为默认</div>
              <div className="text-[10.5px] text-muted">兼容旧版 TranslatorMode；面板与快捷输入可随时切换</div>
            </div>
            <Toggle checked={draft.TranslatorMode} onChange={(v) => set('TranslatorMode', v)} label="默认翻译模式" />
          </div>
        </div>
      </SectionCard>

      <SectionCard
        icon={<Volume2 size={15} />}
        title="语音与 TTS"
        subtitle="统一由 Rust rodio 播放：预录语音与 TTS 不打架，切换时 80ms 淡出无爆音，并实时输出 60Hz RMS 声波。"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/[0.06] bg-white/65 px-3 py-2.5">
          <div className="flex items-center gap-2">
            <span className={`h-2 w-2 rounded-full ${tts?.activeProvider === 'sovits' ? 'bg-ok' : tts?.activeProvider === 'edge' ? 'bg-accent' : 'bg-danger'}`} />
            <span className="text-[12px] font-medium text-ink">{activeTtsLabel}</span>
            <span className="text-[10.5px] text-muted">
              {runtime?.audioAvailable === false ? '· 未检测到音频输出设备' : '· 音频设备就绪'}
            </span>
            {tts?.message && <span className="text-[10.5px] text-gold">{tts.message}</span>}
          </div>
          <div className="flex items-center gap-1.5">
            <button type="button" className="btn btn-ghost h-8 text-xs" disabled={refreshingTts} onClick={refreshTts}>
              <RefreshCw size={12} className={refreshingTts ? 'spin' : ''} />
              刷新状态
            </button>
            <button type="button" className="btn btn-ghost h-8 text-xs" onClick={prewarm}>
              预合成当前形态
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          {TTS_OPTIONS.map((opt) => {
            const active = draft.TtsProvider === opt.id
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${
                  active ? 'border-accent/50 bg-accent/[0.07]' : 'border-black/[0.06] bg-white/65 hover:border-accent/25'
                }`}
                onClick={() => set('TtsProvider', opt.id)}
              >
                <div className={`text-[12px] font-semibold ${active ? 'text-accent-strong' : 'text-ink'}`}>{opt.label}</div>
                <div className="mt-0.5 text-[10.5px] leading-tight text-muted">{opt.desc}</div>
              </button>
            )
          })}
        </div>

        <div className="mt-3 flex items-center justify-between gap-4 rounded-xl border border-black/[0.06] bg-white/65 px-3 py-2.5">
          <div>
            <div className="text-[12px] font-medium text-ink">语音朗读</div>
            <div className="text-[10.5px] text-muted">关闭后仅显示字幕气泡，静音所有预录台词与 TTS</div>
          </div>
          <Toggle checked={draft.EnableVoice} onChange={(v) => set('EnableVoice', v)} label="语音朗读" />
        </div>

        <div className="mt-3 grid grid-cols-3 gap-3">
          <Slider
            label="语音音量"
            value={draft.VoiceVolume}
            min={0}
            max={1}
            step={0.02}
            onChange={(v) => set('VoiceVolume', v)}
            format={(v) => `${Math.round(v * 100)}%`}
          />
          <div className="col-span-2">
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span className="font-medium text-ink-soft">语音引擎参数（GPT-SoVITS）</span>
              <button
                type="button"
                className="btn btn-quiet h-6 px-1.5 text-[10.5px]"
                onClick={() => setShowAdvanced((v) => !v)}
              >
                {showAdvanced ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                {showAdvanced ? '收起' : '展开'}
              </button>
            </div>
            {showAdvanced ? (
              <div className="grid grid-cols-3 gap-2">
                <input
                  className="field"
                  aria-label="VoiceBaseUrl"
                  value={draft.VoiceBaseUrl}
                  placeholder="http://127.0.0.1:9880"
                  onChange={(e) => set('VoiceBaseUrl', e.target.value)}
                />
                <input
                  className="field"
                  aria-label="VoicePythonPath"
                  value={draft.VoicePythonPath}
                  placeholder="python.exe 路径（可留空）"
                  onChange={(e) => set('VoicePythonPath', e.target.value)}
                />
                <input
                  className="field"
                  aria-label="VoiceServerDir"
                  value={draft.VoiceServerDir}
                  placeholder="GPT-SoVITS 目录（可留空）"
                  onChange={(e) => set('VoiceServerDir', e.target.value)}
                />
              </div>
            ) : (
              <div className="truncate rounded-lg border border-black/[0.05] bg-paper px-2.5 py-1.5 text-[10.5px] text-muted">
                {draft.VoiceBaseUrl} · 未安装本地 voice/ 时自动使用 Edge-TTS（ja-JP-NanamiNeural）
              </div>
            )}
          </div>
        </div>
      </SectionCard>

      <SectionCard
        icon={<MonitorSmartphone size={15} />}
        title="桌面行为"
        subtitle="全屏防打扰、强制穿透、开机自启、本地环境感知与桌宠缩放。"
      >
        <div className="grid grid-cols-3 gap-2">
          {FULLSCREEN_OPTIONS.map((opt) => {
            const active = draft.FullscreenPolicy === opt.id
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${
                  active ? 'border-accent/50 bg-accent/[0.07]' : 'border-black/[0.06] bg-white/65 hover:border-accent/25'
                }`}
                onClick={() => set('FullscreenPolicy', opt.id)}
              >
                <div className={`text-[12px] font-semibold ${active ? 'text-accent-strong' : 'text-ink'}`}>{opt.label}</div>
                <div className="mt-0.5 text-[10.5px] leading-tight text-muted">{opt.desc}</div>
              </button>
            )
          })}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.06] bg-white/65 px-3 py-2.5">
            <div>
              <div className="text-[12px] font-medium text-ink">强制穿透模式</div>
              <div className="text-[10.5px] text-muted">全窗半透明 0.45 且不拦截鼠标（快捷键 Alt+Shift+P）</div>
            </div>
            <Toggle checked={draft.ClickThrough} onChange={(v) => set('ClickThrough', v)} label="强制穿透" />
          </div>
          <div className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.06] bg-white/65 px-3 py-2.5">
            <div>
              <div className="text-[12px] font-medium text-ink">开机自启</div>
              <div className="text-[10.5px] text-muted">登录 Windows 后自动在托盘启动雪乃</div>
            </div>
            <Toggle checked={draft.AutoStart} onChange={(v) => set('AutoStart', v)} label="开机自启" />
          </div>
          <div className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.06] bg-white/65 px-3 py-2.5">
            <div>
              <div className="text-[12px] font-medium text-ink">本地环境感知</div>
              <div className="text-[10.5px] text-muted">深夜编码 / 久未互动时克制提醒；纯本地、≥45 分钟冷却、02:00–06:59 免打扰</div>
            </div>
            <Toggle checked={draft.EnableAmbientContext} onChange={(v) => set('EnableAmbientContext', v)} label="本地环境感知" />
          </div>
          <div className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.06] bg-white/65 px-3 py-2.5">
            <div>
              <div className="text-[12px] font-medium text-ink">当前渲染模式</div>
              <div className="text-[10.5px] text-muted">一键切换；模型缺失时自动回退立绘并在「衣橱」导入模型</div>
            </div>
            <div className="flex shrink-0 items-center gap-0.5 rounded-full border border-black/[0.06] bg-paper p-0.5">
              {([
                { id: 'sprite', label: '立绘' },
                { id: 'vrm', label: 'VRM' },
                { id: 'live2d', label: 'Live2D' },
              ] as const).map((m) => {
                const active = settings.RendererMode === m.id
                return (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={active}
                    className={`flex h-6 items-center rounded-full px-2 text-[10.5px] font-medium transition-colors ${
                      active ? 'bg-accent text-white shadow-sm' : 'text-ink-soft hover:bg-accent/10'
                    }`}
                    onClick={() => switchRenderer(m.id)}
                  >
                    {m.label}
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        <div className="mt-3 max-w-[360px]">
          <Slider
            label="桌宠缩放"
            value={Math.round(draft.PetScale * 100)}
            min={75}
            max={200}
            step={5}
            onChange={(v) => set('PetScale', v / 100)}
            format={(v) => `${v}%`}
          />
        </div>
      </SectionCard>

      <SectionCard
        icon={<Languages size={15} />}
        title="气泡显示"
        subtitle="气泡支持三种显示模式，也可在气泡右下角一键循环切换。"
      >
        <div className="grid grid-cols-2 gap-2">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.06] bg-white/65 px-3 py-2.5">
            <div>
              <div className="text-[12px] font-medium text-ink">振假名注音</div>
              <div className="text-[10.5px] text-muted">为日语汉字标注平假名（kuromoji 分词）</div>
            </div>
            <Toggle checked={draft.ShowFurigana} onChange={(v) => set('ShowFurigana', v)} label="振假名注音" />
          </div>
          <div className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.06] bg-white/65 px-3 py-2.5">
            <div>
              <div className="text-[12px] font-medium text-ink">日中双语对照</div>
              <div className="text-[10.5px] text-muted">在日语下方显示淡灰中文对照（开启时同时显示振假名）</div>
            </div>
            <Toggle
              checked={draft.BilingualBubble}
              onChange={(v) => {
                set('BilingualBubble', v)
                if (v) set('ShowFurigana', true)
              }}
              label="日中双语对照"
            />
          </div>
        </div>
      </SectionCard>

      <div className="sticky bottom-0 z-10 flex items-center justify-between gap-3 rounded-2xl border border-accent/15 bg-white/92 px-4 py-2.5 shadow-[0_-4px_18px_rgba(17,38,52,0.07)] backdrop-blur-xl">
        <div className="min-w-0">
          {formError ? (
            <div className="truncate text-[11.5px] font-medium text-danger" role="alert">
              {formError}
            </div>
          ) : dirty ? (
            <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-gold">
              <SlidersHorizontal size={13} />
              有未保存的更改
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-[11.5px] text-muted">
              <CheckCircle2 size={13} className="text-ok" />
              所有更改已保存
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" className="btn btn-ghost h-9" disabled={!dirty || saving} onClick={reset}>
            重置
          </button>
          <button type="button" className="btn btn-primary h-9" disabled={!dirty || saving} onClick={save}>
            {saving ? <RefreshCw size={14} className="spin" /> : <Save size={14} />}
            {saving ? '保存中…' : '保存设置'}
          </button>
        </div>
      </div>
    </div>
  )
}
