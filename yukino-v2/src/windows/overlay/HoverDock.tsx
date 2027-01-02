import {
  Hand,
  MessageCircle,
  MousePointerClick,
  Shirt,
  Timer,
  Volume2,
  VolumeX,
  type LucideIcon,
} from 'lucide-react'

type DockAction = 'headpat' | 'focus' | 'wardrobe' | 'ask' | 'mute' | 'clickthrough'

interface HoverDockProps {
  voiceEnabled: boolean
  focusActive: boolean
  onAction: (action: DockAction) => void
}

interface DockItem {
  action: DockAction
  label: string
  icon: LucideIcon
  active?: boolean
}

export function HoverDock({ voiceEnabled, focusActive, onAction }: HoverDockProps) {
  const items: DockItem[] = [
    { action: 'headpat', label: '摸头', icon: Hand },
    { action: 'focus', label: focusActive ? '结束专注' : '专注', icon: Timer, active: focusActive },
    { action: 'wardrobe', label: '衣橱', icon: Shirt },
    { action: 'ask', label: '问一句', icon: MessageCircle },
    { action: 'mute', label: voiceEnabled ? '静音' : '开启语音', icon: voiceEnabled ? Volume2 : VolumeX, active: !voiceEnabled },
    { action: 'clickthrough', label: '穿透', icon: MousePointerClick },
  ]
  return (
    <div
      data-interactive="true"
      className="glass-soft animate-pop-in pointer-events-auto flex items-center gap-0.5 rounded-full px-1.5 py-1.5 shadow-[0_10px_26px_rgba(17,38,52,0.16)]"
      role="toolbar"
      aria-label="快捷操作"
    >
      {items.map((item) => {
        const Icon = item.icon
        return (
          <button
            key={item.action}
            type="button"
            aria-label={item.label}
            className={`group relative flex h-8 w-8 items-center justify-center rounded-full transition-colors duration-150 ${
              item.active
                ? 'bg-accent text-white shadow-[0_3px_9px_rgba(41,91,107,0.28)]'
                : 'text-ink-soft hover:bg-accent/10 hover:text-accent-strong'
            }`}
            onClick={() => onAction(item.action)}
          >
            <Icon size={15} strokeWidth={2} />
            <span className="pointer-events-none absolute -top-8 left-1/2 hidden -translate-x-1/2 whitespace-nowrap rounded-md border border-black/[0.06] bg-white/95 px-1.5 py-0.5 text-[10px] font-medium text-ink shadow-sm group-hover:block">
              {item.label}
            </span>
          </button>
        )
      })}
    </div>
  )
}
