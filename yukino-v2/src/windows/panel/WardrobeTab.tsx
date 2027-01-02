import { useState } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import {
  Box,
  Check,
  FileUp,
  FolderOpen,
  Image as ImageIcon,
  RefreshCw,
  Shirt,
  Smile,
  Sparkles,
} from 'lucide-react'
import { Toggle } from '../../components/Toggle'
import { pushToast } from '../../components/ToastHost'
import { forms, thumbUrl } from '../../data/catalog'
import { api, emitEvent } from '../../lib/tauri'
import type { AppSettings, PetFormId, RuntimeStatus } from '../../lib/types'

interface WardrobeTabProps {
  settings: AppSettings
  runtime: RuntimeStatus | null
  onSettings: (next: AppSettings) => void
  onRefreshRuntime: () => void
}

const MODES: Array<{ id: 'sprite' | 'live2d' | 'vrm'; title: string; subtitle: string; icon: typeof ImageIcon }> = [
  { id: 'sprite', title: '10 套立绘', subtitle: 'PixiJS 8 · WebP 图集 · 零依赖', icon: ImageIcon },
  { id: 'live2d', title: 'Live2D', subtitle: 'Cubism 4 · 骨骼物理 · 口型同步', icon: Smile },
  { id: 'vrm', title: 'VRM 3D', subtitle: 'Three.js + three-vrm · 眼球/头部跟随', icon: Box },
]

export function WardrobeTab({ settings, runtime, onSettings, onRefreshRuntime }: WardrobeTabProps) {
  const [busy, setBusy] = useState(false)
  const current = settings.PetFormId

  const selectForm = async (formId: PetFormId) => {
    if (busy) return
    setBusy(true)
    try {
      const next = await api.setFormSelection(formId, false, true)
      onSettings({ ...settings, ...next, ApiKey: settings.ApiKey })
    } catch (err) {
      pushToast('error', `换装失败：${String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const toggleAuto = async (enabled: boolean) => {
    setBusy(true)
    try {
      const next = await api.setFormSelection(settings.PetFormId, enabled, enabled)
      onSettings({ ...settings, ...next, ApiKey: settings.ApiKey })
      pushToast('info', enabled ? '已开启按季节与双休日自动换装' : '已关闭自动换装')
    } catch (err) {
      pushToast('error', `自动换装设置失败：${String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const setMode = async (mode: 'sprite' | 'live2d' | 'vrm') => {
    if (mode === 'vrm' && !settings.VrmModelPath.trim()) {
      pushToast('warning', '尚未导入 VRM 模型，请先点击「选择 .vrm 文件」。')
      return
    }
    if (mode === 'live2d' && !settings.Live2DModelPath.trim()) {
      pushToast('warning', '尚未导入 Live2D 模型，请先点击「导入模型目录」。')
      return
    }
    try {
      const next = await api.patchSettings({ RendererMode: mode })
      onSettings({ ...settings, ...next, ApiKey: settings.ApiKey })
      onRefreshRuntime()
      pushToast('success', `已切换为 ${MODES.find((m) => m.id === mode)?.title ?? mode} 模式`)
    } catch (err) {
      pushToast('error', `切换渲染模式失败：${String(err)}`)
    }
  }

  const importVrm = async () => {
    try {
      const picked = await open({
        multiple: false,
        directory: false,
        title: '选择 VRM 模型文件',
        filters: [{ name: 'VRM 模型', extensions: ['vrm'] }],
      })
      if (!picked || Array.isArray(picked)) return
      const next = await api.patchSettings({ VrmModelPath: picked, RendererMode: 'vrm' })
      onSettings({ ...settings, ...next, ApiKey: settings.ApiKey })
      onRefreshRuntime()
      pushToast('success', 'VRM 模型已导入并切换渲染模式')
    } catch (err) {
      pushToast('error', `导入 VRM 失败：${String(err)}`)
    }
  }

  const importLive2d = async () => {
    try {
      const picked = await open({
        multiple: false,
        directory: true,
        title: '选择包含 .model3.json 的 Live2D 模型目录',
      })
      if (!picked || Array.isArray(picked)) return
      const modelPath = await api.importLive2dModel(picked)
      const next = await api.patchSettings({ Live2DModelPath: modelPath, RendererMode: 'live2d' })
      onSettings({ ...settings, ...next, ApiKey: settings.ApiKey })
      onRefreshRuntime()
      pushToast('success', 'Live2D 模型已导入；如缺少 Cubism Core，将自动回退为立绘')
    } catch (err) {
      pushToast('error', `导入 Live2D 失败：${String(err)}`)
    }
  }

  const currentMode = settings.RendererMode
  const vrmReady = runtime?.vrmModelExists ?? false
  const live2dReady = runtime?.live2dModelExists ?? false

  return (
    <div className="space-y-5">
      {/* Auto switch + summary */}
      <section className="panel-card flex items-center justify-between gap-4 p-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent-strong">
            <Shirt size={18} />
          </span>
          <div className="min-w-0">
            <div className="text-[13.5px] font-semibold text-ink">按季节与双休日自动换装</div>
            <div className="mt-0.5 text-[11.5px] text-muted">
              周六换上白色贝雷帽约会服，周日双马尾连衣裙，5–9 月工作日夏季校服，其余时间冬服西装。
            </div>
          </div>
        </div>
        <Toggle checked={settings.AutoSwitchForm} onChange={toggleAuto} label="自动换装" disabled={busy} />
      </section>

      {/* 2x5 visual wardrobe */}
      <section>
        <div className="mb-2.5 flex items-end justify-between">
          <div>
            <h2 className="text-[13.5px] font-semibold text-ink">全部服装</h2>
            <p className="text-[11px] text-muted">点击任意服装立即换装，并播放该形态专属台词。</p>
          </div>
          <span className="chip">
            <Check size={11} />
            当前：{forms.find((f) => f.id === current)?.label ?? current}
          </span>
        </div>
        <div className="grid grid-cols-5 gap-3">
          {forms.map((form) => {
            const active = form.id === current
            return (
              <button
                key={form.id}
                type="button"
                disabled={busy}
                aria-pressed={active}
                title={`${form.label} · ${form.description}`}
                className={`group relative flex flex-col overflow-hidden rounded-2xl border bg-white/80 p-2 text-left transition-all duration-150 disabled:opacity-60 ${
                  active
                    ? 'border-accent/60 shadow-[0_6px_20px_rgba(41,91,107,0.14)] ring-2 ring-accent/10'
                    : 'border-black/[0.07] hover:-translate-y-0.5 hover:border-accent/30 hover:shadow-[0_8px_22px_rgba(17,38,52,0.09)]'
                }`}
                onClick={() => selectForm(form.id)}
                onMouseEnter={() => {
                  emitEvent('pet-prefetch-form', { formId: form.id }).catch(() => undefined)
                }}
              >
                <div className="relative mb-2 flex h-[116px] items-center justify-center overflow-hidden rounded-xl bg-gradient-to-b from-[#f4f8fa] to-[#e9f0f3]">
                  <img
                    src={thumbUrl(form.id)}
                    alt={form.label}
                    draggable={false}
                    className="h-full w-auto max-w-full object-contain transition-transform duration-200 group-hover:scale-[1.04]"
                    style={{ aspectRatio: '192 / 208' }}
                  />
                  {form.snow && (
                    <span className="absolute left-1.5 top-1.5 rounded-full bg-white/85 px-1.5 py-px text-[9px] font-medium text-accent-strong shadow-sm">
                      冬
                    </span>
                  )}
                  {active && (
                    <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-accent text-white shadow">
                      <Check size={12} strokeWidth={3} />
                    </span>
                  )}
                </div>
                <div className={`truncate text-[11.5px] font-semibold ${active ? 'text-accent-strong' : 'text-ink'}`}>{form.label}</div>
                <div className="mt-0.5 line-clamp-2 h-[27px] text-[10px] leading-[1.35] text-muted">{form.description}</div>
              </button>
            )
          })}
        </div>
      </section>

      {/* Renderer modes */}
      <section>
        <div className="mb-2.5 flex items-end justify-between">
          <div>
            <h2 className="text-[13.5px] font-semibold text-ink">渲染模式</h2>
            <p className="text-[11px] text-muted">同一套 IPetRenderer 抽象，随时切换；模型缺失时自动回退立绘，不崩溃。</p>
          </div>
          {currentMode !== 'sprite' && (
            <button type="button" className="btn btn-ghost h-8 px-3 text-xs" onClick={() => setMode('sprite')}>
              <RefreshCw size={12} />
              回退 2D 立绘
            </button>
          )}
        </div>
        <div className="grid grid-cols-3 gap-3">
          {MODES.map((m) => {
            const Icon = m.icon
            const active = currentMode === m.id
            const missing =
              (m.id === 'vrm' && !vrmReady) || (m.id === 'live2d' && !live2dReady)
            return (
              <div
                key={m.id}
                className={`flex flex-col rounded-2xl border bg-white/80 p-3.5 transition-all ${
                  active ? 'border-accent/60 ring-2 ring-accent/10' : 'border-black/[0.07]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-[13px] font-semibold text-ink">
                    <Icon size={16} className={active ? 'text-accent' : 'text-muted'} />
                    {m.title}
                  </span>
                  {active && <span className="chip">当前</span>}
                </div>
                <div className="mt-1 text-[10.5px] leading-relaxed text-muted">{m.subtitle}</div>

                {m.id === 'sprite' && (
                  <button type="button" className="btn btn-primary mt-3 h-8 text-xs" disabled={active} onClick={() => setMode('sprite')}>
                    <ImageIcon size={13} />
                    {active ? '正在使用' : '切换立绘'}
                  </button>
                )}

                {m.id === 'vrm' && (
                  <div className="mt-3 space-y-2">
                    <div className="truncate rounded-lg border border-black/[0.06] bg-paper px-2 py-1.5 text-[10.5px] text-ink-soft" title={settings.VrmModelPath || '未导入'}>
                      {settings.VrmModelPath || '尚未导入 .vrm 模型文件'}
                    </div>
                    <div className="flex gap-1.5">
                      <button type="button" className="btn btn-ghost h-8 flex-1 px-2 text-[11.5px]" onClick={importVrm}>
                        <FileUp size={13} />
                        选择 .vrm
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary h-8 px-3 text-[11.5px]"
                        disabled={active || !settings.VrmModelPath}
                        onClick={() => setMode('vrm')}
                      >
                        {active ? '使用中' : missing ? '未就绪' : '切换'}
                      </button>
                    </div>
                  </div>
                )}

                {m.id === 'live2d' && (
                  <div className="mt-3 space-y-2">
                    <div className="truncate rounded-lg border border-black/[0.06] bg-paper px-2 py-1.5 text-[10.5px] text-ink-soft" title={settings.Live2DModelPath || '未导入'}>
                      {settings.Live2DModelPath || '尚未导入 .model3.json 模型'}
                    </div>
                    <div className="flex gap-1.5">
                      <button type="button" className="btn btn-ghost h-8 flex-1 px-2 text-[11.5px]" onClick={importLive2d}>
                        <FolderOpen size={13} />
                        导入目录
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary h-8 px-3 text-[11.5px]"
                        disabled={active || !settings.Live2DModelPath}
                        onClick={() => setMode('live2d')}
                      >
                        {active ? '使用中' : missing ? '未就绪' : '切换'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
        <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-black/[0.05] bg-white/60 px-3 py-2 text-[10.5px] leading-relaxed text-muted">
          <Sparkles size={13} className="mt-[1px] shrink-0 text-accent/70" />
          <span>
            Live2D 需要官方 Cubism Core 运行时：将 <code className="rounded bg-black/[0.05] px-1">live2dcubismcore.min.js</code> 放入模型目录或应用
            <code className="rounded bg-black/[0.05] px-1"> public/live2d/ </code>
            后即可加载；VRM 使用 MIT 协议的 Three.js + @pixiv/three-vrm，无额外授权依赖。模型缺失或加载失败时自动回退 2D 立绘并提示。
          </span>
        </div>
      </section>
    </div>
  )
}
