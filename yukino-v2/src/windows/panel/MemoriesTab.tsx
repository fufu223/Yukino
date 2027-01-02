import { useEffect, useState } from 'react'
import { BookOpen, HeartHandshake, Plus, Sparkles, Star, UserRound } from 'lucide-react'
import { ConfirmInline } from '../../components/ConfirmInline'
import { Slider } from '../../components/Slider'
import { pushToast } from '../../components/ToastHost'
import { api } from '../../lib/tauri'
import type { MemoryItem } from '../../lib/types'

type Category = MemoryItem['category']

const CATEGORIES: Array<{ id: Category; label: string; hint: string; icon: typeof UserRound }> = [
  { id: 'UserInfo', label: '个人信息', hint: '姓名、职业、作息等稳定信息', icon: UserRound },
  { id: 'Preference', label: '长期偏好', hint: '饮食、作品、习惯等喜好', icon: Sparkles },
  { id: 'Experience', label: '重要经历', hint: '值得记住的事件与经历', icon: BookOpen },
  { id: 'Relationship', label: '关系事件', hint: '双方之间重要的约定与时刻', icon: HeartHandshake },
]

function categoryMeta(cat: string) {
  return CATEGORIES.find((c) => c.id === cat) ?? CATEGORIES[0]
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
}

export function MemoriesTab() {
  const [memories, setMemories] = useState<MemoryItem[]>([])
  const [loading, setLoading] = useState(true)
  const [category, setCategory] = useState<Category>('UserInfo')
  const [content, setContent] = useState('')
  const [importance, setImportance] = useState(3)
  const [adding, setAdding] = useState(false)

  const load = async () => {
    try {
      const list = await api.dbGetMemories()
      setMemories(list)
    } catch (err) {
      pushToast('error', `读取记忆失败：${String(err)}`)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const add = async () => {
    const text = content.trim()
    if (!text) {
      pushToast('warning', '请先写下要记住的内容。')
      return
    }
    if (text.length > 300) {
      pushToast('warning', '单条记忆请控制在 300 字以内。')
      return
    }
    setAdding(true)
    try {
      const created = await api.dbAddMemory(category, text, importance)
      setMemories((prev) => [created, ...prev].sort((a, b) => b.importance - a.importance || a.id - b.id))
      setContent('')
      pushToast('success', '已记入长期记忆本')
    } catch (err) {
      pushToast('error', `添加记忆失败：${String(err)}`)
    } finally {
      setAdding(false)
    }
  }

  const remove = async (id: number) => {
    try {
      await api.dbDeleteMemory(id)
      setMemories((prev) => prev.filter((m) => m.id !== id))
      pushToast('success', '已删除该条记忆')
    } catch (err) {
      pushToast('error', `删除记忆失败：${String(err)}`)
    }
  }

  return (
    <div className="space-y-5">
      <section className="panel-card p-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-[13.5px] font-semibold text-ink">新增记忆</h2>
            <p className="mt-0.5 text-[11px] text-muted">对话时按相关度与重要度自动挑选最多 6 条带入雪乃的上下文。</p>
          </div>
          <span className="chip">
            <BookOpen size={11} />
            共 {memories.length} 条
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {CATEGORIES.map((c) => {
            const Icon = c.icon
            const active = category === c.id
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={active}
                className={`flex items-start gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors ${
                  active ? 'border-accent/45 bg-accent/[0.07]' : 'border-black/[0.06] bg-white/70 hover:border-accent/25'
                }`}
                onClick={() => setCategory(c.id)}
              >
                <Icon size={15} className={`mt-0.5 ${active ? 'text-accent' : 'text-muted'}`} />
                <span className="min-w-0">
                  <span className={`block text-[12px] font-semibold ${active ? 'text-accent-strong' : 'text-ink'}`}>{c.label}</span>
                  <span className="mt-0.5 block text-[10.5px] leading-tight text-muted">{c.hint}</span>
                </span>
              </button>
            )
          })}
        </div>

        <div className="mt-3 flex items-end gap-3">
          <div className="min-w-0 flex-1">
            <label htmlFor="memory-content" className="mb-1 block text-[11px] font-medium text-ink-soft">
              记忆内容
            </label>
            <input
              id="memory-content"
              className="field"
              value={content}
              maxLength={300}
              placeholder="例如：喜欢在深夜写 Rust 代码，讨厌被催促"
              onChange={(e) => setContent(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  add().catch(() => undefined)
                }
              }}
            />
          </div>
          <div className="w-[168px] shrink-0">
            <Slider
              label="重要度"
              value={importance}
              min={1}
              max={5}
              step={1}
              onChange={setImportance}
              format={(v) => `${v} / 5`}
            />
          </div>
          <button type="button" className="btn btn-primary h-9 shrink-0" disabled={adding || !content.trim()} onClick={add}>
            <Plus size={14} />
            记下来
          </button>
        </div>
      </section>

      <section>
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="text-[13.5px] font-semibold text-ink">长期记忆本</h2>
          <span className="text-[10.5px] text-muted">仅保存在本机数据库，不会上传</span>
        </div>
        {loading ? (
          <div className="panel-card p-6 text-center text-[12px] text-muted">正在读取记忆…</div>
        ) : memories.length === 0 ? (
          <div className="panel-card flex flex-col items-center gap-2 px-6 py-10 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-accent/10 text-accent">
              <BookOpen size={20} />
            </span>
            <div className="text-[13px] font-semibold text-ink">记忆本还是空的</div>
            <div className="max-w-[320px] text-[11.5px] leading-relaxed text-muted">
              写下雪乃应该记住的事情，比如你的偏好、作息或重要约定。她会在之后的对话里自然地想起。
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {memories.map((m) => {
              const meta = categoryMeta(m.category)
              const Icon = meta.icon
              return (
                <article key={m.id} className="panel-card flex items-start gap-3 p-3.5">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent-strong">
                    <Icon size={15} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex flex-wrap items-center gap-2">
                      <span className="chip">{meta.label}</span>
                      <span className="flex items-center gap-0.5" aria-label={`重要度 ${m.importance} / 5`}>
                        {Array.from({ length: 5 }, (_, i) => (
                          <Star
                            key={i}
                            size={11}
                            className={i < m.importance ? 'fill-gold text-gold' : 'text-black/15'}
                            strokeWidth={1.8}
                          />
                        ))}
                      </span>
                      <span className="text-[10px] text-muted">记于 {formatDate(m.createdAt)}</span>
                    </div>
                    <p className="whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-ink">{m.content}</p>
                  </div>
                  <ConfirmInline
                    title="删除这条记忆？"
                    description="删除后雪乃将不再记得这件事。"
                    onConfirm={() => remove(m.id)}
                  />
                </article>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
