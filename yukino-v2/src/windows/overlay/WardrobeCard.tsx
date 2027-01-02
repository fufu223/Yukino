import { Check, Image as ImageIcon, Shirt, Smile, Box, X } from 'lucide-react'
import { Toggle } from '../../components/Toggle'
import { forms, thumbUrl } from '../../data/catalog'
import type { AppSettings, PetFormId } from '../../lib/types'

interface WardrobeCardProps {
  settings: AppSettings
  onSelectForm: (formId: PetFormId) => void
  onHoverForm?: (formId: PetFormId) => void
  onToggleAuto: (enabled: boolean) => void
  onSetRenderer: (mode: 'sprite' | 'live2d' | 'vrm') => void
  onClose: () => void
}

const RENDERERS: Array<{ mode: 'sprite' | 'live2d' | 'vrm'; label: string; icon: typeof ImageIcon }> = [
  { mode: 'sprite', label: '10 套立绘', icon: ImageIcon },
  { mode: 'live2d', label: 'Live2D', icon: Smile },
  { mode: 'vrm', label: 'VRM 3D', icon: Box },
]

export function WardrobeCard({ settings, onSelectForm, onHoverForm, onToggleAuto, onSetRenderer, onClose }: WardrobeCardProps) {
  const current = settings.PetFormId
  const mode = settings.RendererMode
  return (
    <div
      data-interactive="true"
      className="glass animate-pop-in pointer-events-auto w-[372px] rounded-[18px] p-3.5 text-left"
      role="dialog"
      aria-label="衣橱"
    >
      <div className="mb-2.5 flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent/10 text-accent-strong">
            <Shirt size={15} />
          </span>
          <div>
            <div className="text-[13px] font-semibold leading-tight text-ink">衣橱</div>
            <div className="text-[10.5px] leading-tight text-muted">10 套服装 · 点击即刻换装</div>
          </div>
        </div>
        <button type="button" className="icon-btn -mr-1 -mt-1 h-7 w-7 rounded-lg" aria-label="关闭衣橱" title="关闭" onClick={onClose}>
          <X size={14} />
        </button>
      </div>

      <div className="grid grid-cols-5 gap-1.5">
        {forms.map((form) => {
          const active = form.id === current
          return (
            <button
              key={form.id}
              type="button"
              title={`${form.label} · ${form.description}`}
              aria-label={`换上 ${form.label}`}
              aria-pressed={active}
              className={`group relative flex flex-col items-center rounded-xl border px-1 pb-1.5 pt-1 transition-all duration-150 ${
                active
                  ? 'border-accent/55 bg-accent/[0.07] shadow-[0_0_0_2px_rgba(41,91,107,0.08)]'
                  : 'border-black/[0.06] bg-white/55 hover:border-accent/30 hover:bg-white/90'
              }`}
              onClick={() => onSelectForm(form.id)}
              onMouseEnter={() => onHoverForm?.(form.id)}
            >
              <div className="relative h-[62px] w-full overflow-hidden rounded-lg">
                <img
                  src={thumbUrl(form.id)}
                  alt={form.label}
                  draggable={false}
                  className="h-full w-full object-contain transition-transform duration-200 group-hover:scale-[1.04]"
                />
                {active && (
                  <span className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-accent text-white shadow">
                    <Check size={10} strokeWidth={3} />
                  </span>
                )}
              </div>
              <span className={`mt-0.5 line-clamp-2 w-full text-center text-[9.5px] leading-[1.25] ${active ? 'font-semibold text-accent-strong' : 'text-ink-soft'}`}>
                {form.label}
              </span>
            </button>
          )
        })}
      </div>

      <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-black/[0.06] bg-white/55 px-2.5 py-2">
        <div className="min-w-0">
          <div className="text-[11.5px] font-medium text-ink">按季节与双休日自动换装</div>
          <div className="text-[10px] leading-tight text-muted">周六贝雷帽 · 周日双马尾 · 5–9 月夏季校服</div>
        </div>
        <Toggle checked={settings.AutoSwitchForm} onChange={onToggleAuto} label="自动换装" />
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-2">
        <span className="text-[10.5px] font-medium text-muted">渲染模式</span>
        <div className="flex items-center gap-1 rounded-full border border-black/[0.06] bg-white/55 p-0.5">
          {RENDERERS.map((r) => {
            const Icon = r.icon
            const active = mode === r.mode
            return (
              <button
                key={r.mode}
                type="button"
                className={`flex h-6 items-center gap-1 rounded-full px-2 text-[10px] font-medium transition-colors ${
                  active ? 'bg-accent text-white shadow-sm' : 'text-ink-soft hover:bg-accent/10'
                }`}
                aria-pressed={active}
                onClick={() => onSetRenderer(r.mode)}
              >
                <Icon size={11} />
                {r.label}
              </button>
            )
          })}
        </div>
      </div>
      {(mode === 'vrm' || mode === 'live2d') && (
        <div className="mt-1.5 text-right text-[9.5px] text-muted">
          {mode === 'vrm'
            ? settings.VrmModelPath
              ? 'VRM 模型已配置；口型与视线跟随已启用'
              : '尚未导入 VRM 模型，将在设置中配置路径'
            : settings.Live2DModelPath
              ? 'Live2D 模型已导入；需要 Cubism Core 运行时'
              : '尚未导入 Live2D 模型，将在设置中导入'}
        </div>
      )}
    </div>
  )
}
