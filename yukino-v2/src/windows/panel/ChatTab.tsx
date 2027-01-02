import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  Check,
  Copy,
  Languages,
  Loader2,
  MessageCircle,
  MessagesSquare,
  Plus,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react'
import { pushToast } from '../../components/ToastHost'
import { api, EVENT, makeRequestId, onEventTyped } from '../../lib/tauri'
import type { AiStreamPayload, ChatMessage, ChatSession } from '../../lib/types'

function formatTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return sameDay ? `${hh}:${mm}` : `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`
}

export function ChatTab() {
  const [sessions, setSessions] = useState<ChatSession[]>([])
  const [activeId, setActiveId] = useState<number>(1)
  const activeIdRef = useRef(1)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [input, setInput] = useState('')
  const [mode, setMode] = useState<'chat' | 'translate'>('chat')
  const [streamingId, setStreamingId] = useState<string | null>(null)
  const streamingIdRef = useRef<string | null>(null)
  const [streamText, setStreamText] = useState('')
  const [streamMode, setStreamMode] = useState<'chat' | 'translate'>('chat')
  const [streamingSession, setStreamingSession] = useState<number>(1)
  const streamingSessionRef = useRef<number>(1)
  const [pendingUser, setPendingUser] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<number | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [copiedId, setCopiedId] = useState<number | null>(null)
  const [composing, setComposing] = useState(false)
  const composingRef = useRef(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const copyTimerRef = useRef<number | null>(null)
  const mountedRef = useRef(true)

  const loadSessions = async (selectId?: number) => {
    try {
      const list = await api.dbListSessions()
      setSessions(list)
      if (selectId !== undefined) {
        setActiveId(selectId)
        activeIdRef.current = selectId
      } else if (!list.some((s) => s.id === activeIdRef.current) && list.length > 0) {
        setActiveId(list[0].id)
        activeIdRef.current = list[0].id
      }
      return list
    } catch (err) {
      pushToast('error', `读取会话失败：${String(err)}`)
      return []
    }
  }

  const loadPage = async (sessionId: number, beforeId?: number | null) => {
    try {
      const page = await api.dbLoadPage(sessionId, beforeId ?? null, 100)
      if (!mountedRef.current) return
      if (beforeId) {
        setMessages((prev) => [...page.messages, ...prev])
      } else {
        setMessages(page.messages)
      }
      setHasMore(page.hasMore)
    } catch (err) {
      pushToast('error', `读取对话记录失败：${String(err)}`)
    }
  }

  useEffect(() => {
    mountedRef.current = true
    let unlisten: (() => void) | undefined
    const init = async () => {
      setLoading(true)
      const list = await loadSessions(1)
      const first = list.find((s) => s.id === 1)?.id ?? list[0]?.id ?? 1
      setActiveId(first)
      activeIdRef.current = first
      await loadPage(first, null)
      if (mountedRef.current) setLoading(false)
    }
    init()
    onEventTyped(EVENT.aiStream, (payload: AiStreamPayload) => {
      if (payload.surface !== 'panel') return
      if (payload.requestId !== streamingIdRef.current) return
      if (payload.kind === 'token') {
        setStreamText((prev) => prev + (payload.token ?? ''))
      } else if (payload.kind === 'done' || payload.kind === 'stopped' || payload.kind === 'error') {
        streamingIdRef.current = null
        setStreamingId(null)
        if (payload.kind === 'error') {
          pushToast('error', payload.error || '请求失败，请稍后重试。')
        } else if (payload.kind === 'stopped') {
          pushToast('info', '已停止生成，已收到的文字已保留。')
        }
        setPendingUser(null)
        setStreamText('')
        const sid = streamingSessionRef.current
        loadSessions().then(() => {
          if (activeIdRef.current === sid) {
            loadPage(sid, null).catch(() => undefined)
          }
        })
      }
    })
      .then((fn) => {
        if (mountedRef.current) unlisten = fn
        else fn()
      })
      .catch(() => undefined)
    return () => {
      mountedRef.current = false
      unlisten?.()
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [messages, streamText, pendingUser])

  const selectSession = async (id: number) => {
    if (id === activeIdRef.current) return
    setActiveId(id)
    activeIdRef.current = id
    setPendingDelete(null)
    setConfirmClear(false)
    setMessages([])
    setHasMore(false)
    await loadPage(id, null)
  }

  const createSession = async () => {
    try {
      const created = await api.dbCreateSession('新对话')
      await loadSessions(created.id)
      setMessages([])
      setHasMore(false)
      setPendingDelete(null)
      setConfirmClear(false)
      textareaRef.current?.focus()
    } catch (err) {
      pushToast('error', `新建会话失败：${String(err)}`)
    }
  }

  const deleteSession = async (id: number) => {
    try {
      await api.dbDeleteSession(id)
      setPendingDelete(null)
      const list = await loadSessions()
      if (id === activeIdRef.current) {
        const fallback = list.find((s) => s.id === 1)?.id ?? list[0]?.id ?? 1
        setActiveId(fallback)
        activeIdRef.current = fallback
        await loadPage(fallback, null)
      }
    } catch (err) {
      pushToast('error', `删除会话失败：${String(err)}`)
    }
  }

  const clearSession = async () => {
    setConfirmClear(false)
    try {
      await api.dbClearSession(activeIdRef.current)
      setMessages([])
      setHasMore(false)
      pushToast('success', '已清空当前会话')
    } catch (err) {
      pushToast('error', `清空会话失败：${String(err)}`)
    }
  }

  const loadOlder = async () => {
    if (loadingOlder || !messages.length) return
    setLoadingOlder(true)
    try {
      await loadPage(activeIdRef.current, messages[0].id)
    } finally {
      setLoadingOlder(false)
    }
  }

  const send = async () => {
    const text = input.trim()
    if (!text || streamingIdRef.current) return
    const requestId = makeRequestId('panel')
    const sid = activeIdRef.current
    streamingIdRef.current = requestId
    streamingSessionRef.current = sid
    setStreamingId(requestId)
    setStreamText('')
    setStreamMode(mode)
    setStreamingSession(sid)
    setPendingUser(text)
    setInput('')
    try {
      await api.aiSend({
        requestId,
        input: text,
        mode,
        sessionId: sid,
        speak: false,
        surface: 'panel',
      })
    } catch (err) {
      streamingIdRef.current = null
      setStreamingId(null)
      setPendingUser(null)
      setStreamText('')
      setInput(text)
      pushToast('error', `发送失败：${String(err)}`)
    }
  }

  const stop = () => {
    const id = streamingIdRef.current
    if (id) api.aiStop(id).catch(() => undefined)
  }

  const copyMessage = async (msg: ChatMessage) => {
    try {
      await api.writeClipboard(msg.content)
      setCopiedId(msg.id)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null
        setCopiedId(null)
      }, 1500)
    } catch (err) {
      pushToast('error', `复制失败：${String(err)}`)
    }
  }

  const speakMessage = (msg: ChatMessage) => {
    api.speakText(msg.content, 'tts').catch((err) => pushToast('error', `朗读失败：${String(err)}`))
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      if (composingRef.current || composing || e.nativeEvent.isComposing) return
      e.preventDefault()
      send().catch(() => undefined)
    }
  }

  const activeSession = sessions.find((s) => s.id === activeId)
  const showStreamingHere = streamingId !== null && streamingSession === activeId

  return (
    <div className="flex h-[calc(100vh-176px)] min-h-[430px] gap-3.5">
      {/* Session list */}
      <aside className="panel-card flex w-[208px] shrink-0 flex-col p-2">
        <div className="mb-1.5 flex items-center justify-between px-1.5 pt-1">
          <span className="text-[11.5px] font-semibold text-ink-soft">会话</span>
          <button
            type="button"
            className="icon-btn h-7 w-7 rounded-lg"
            title="新建对话"
            aria-label="新建对话"
            onClick={createSession}
          >
            <Plus size={15} />
          </button>
        </div>
        <div className="scroll-thin min-h-0 flex-1 space-y-0.5 overflow-y-auto">
          {sessions.map((s) => {
            const active = s.id === activeId
            return (
              <div key={s.id}>
                <div
                  className={`group flex items-center gap-1 rounded-xl px-2 py-1.5 transition-colors ${
                    active ? 'bg-accent/10 text-accent-strong' : 'text-ink-soft hover:bg-black/[0.035]'
                  }`}
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    onClick={() => selectSession(s.id)}
                  >
                    <div className={`truncate text-[12px] ${active ? 'font-semibold' : 'font-medium'}`}>{s.title}</div>
                    <div className="mt-0.5 text-[10px] text-muted">{formatTime(s.updatedAt)}</div>
                  </button>
                  {s.id !== 1 && (
                    <button
                      type="button"
                      className="icon-btn h-6 w-6 rounded-md opacity-0 transition-opacity group-hover:opacity-100"
                      title="删除会话"
                      aria-label={`删除会话 ${s.title}`}
                      onClick={() => setPendingDelete(pendingDelete === s.id ? null : s.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
                {pendingDelete === s.id && (
                  <div className="mt-1 flex items-center justify-between gap-1 rounded-lg border border-danger/20 bg-[#fff8f8] px-2 py-1.5 text-[10.5px] text-[#7d2f36]">
                    <span>删除该会话及全部消息？</span>
                    <div className="flex gap-1">
                      <button type="button" className="btn btn-danger h-6 px-1.5 text-[10px]" onClick={() => deleteSession(s.id)}>
                        删除
                      </button>
                      <button type="button" className="btn btn-ghost h-6 px-1.5 text-[10px]" onClick={() => setPendingDelete(null)}>
                        取消
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
        <div className="mt-2 border-t border-black/[0.05] px-1.5 pt-2 text-[10px] leading-relaxed text-muted">
          对话记录保存在本机 <code className="rounded bg-black/[0.05] px-1">yukino.db</code>，与旧版完全互通。
        </div>
      </aside>

      {/* Conversation */}
      <section className="panel-card flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between gap-3 border-b border-black/[0.05] px-4 py-2.5">
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold text-ink">{activeSession?.title ?? '雪乃との対話'}</div>
            <div className="text-[10.5px] text-muted">共 {messages.length} 条{hasMore ? '（还有更早记录）' : ''}</div>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-full border border-black/[0.06] bg-paper p-0.5">
              <button
                type="button"
                className={`flex h-6 items-center gap-1 rounded-full px-2 text-[10.5px] font-medium transition-colors ${
                  mode === 'chat' ? 'bg-accent text-white shadow-sm' : 'text-ink-soft hover:bg-accent/10'
                }`}
                onClick={() => setMode('chat')}
              >
                <MessageCircle size={11} />
                对话
              </button>
              <button
                type="button"
                className={`flex h-6 items-center gap-1 rounded-full px-2 text-[10.5px] font-medium transition-colors ${
                  mode === 'translate' ? 'bg-accent text-white shadow-sm' : 'text-ink-soft hover:bg-accent/10'
                }`}
                onClick={() => setMode('translate')}
              >
                <Languages size={11} />
                翻译
              </button>
            </div>
            {confirmClear ? (
              <div className="flex items-center gap-1 rounded-lg border border-danger/20 bg-[#fff8f8] px-1.5 py-0.5 text-[10.5px] text-[#7d2f36]">
                <span>清空？</span>
                <button type="button" className="btn btn-danger h-6 px-1.5 text-[10px]" onClick={clearSession}>
                  确认
                </button>
                <button type="button" className="btn btn-ghost h-6 px-1.5 text-[10px]" onClick={() => setConfirmClear(false)}>
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="icon-btn h-7 w-7 rounded-lg"
                title="清空当前会话"
                aria-label="清空当前会话"
                disabled={messages.length === 0 || showStreamingHere}
                onClick={() => setConfirmClear(true)}
              >
                <Trash2 size={13} />
              </button>
            )}
          </div>
        </div>

        <div className="scroll-thin min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3.5">
          {loading ? (
            <div className="flex h-full items-center justify-center text-[12px] text-muted">正在读取对话记录…</div>
          ) : messages.length === 0 && !pendingUser ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-accent/10 text-accent">
                <MessagesSquare size={20} />
              </span>
              <div className="text-[13px] font-semibold text-ink">还没有对话</div>
              <div className="max-w-[280px] text-[11.5px] leading-relaxed text-muted">
                在下方输入想说的话，雪乃会用日语回复并记入本地对话历史。切换到「翻译」可得到常体日语译文。
              </div>
              <button type="button" className="btn btn-ghost mt-1 h-8 text-xs" onClick={() => textareaRef.current?.focus()}>
                开始第一句
              </button>
            </div>
          ) : (
            <>
              {hasMore && (
                <div className="flex justify-center">
                  <button type="button" className="btn btn-quiet h-7 text-[11px]" disabled={loadingOlder} onClick={loadOlder}>
                    {loadingOlder ? '加载中…' : '加载更早的消息'}
                  </button>
                </div>
              )}
              {messages.map((m) => {
                const isUser = m.role === 'User'
                if (isUser) {
                  return (
                    <div key={m.id} className="flex justify-end">
                      <div className="max-w-[78%]">
                        <div className="rounded-2xl rounded-br-md bg-accent px-3.5 py-2 text-[13px] leading-relaxed text-white shadow-[0_3px_10px_rgba(41,91,107,0.18)]">
                          <div className="whitespace-pre-wrap break-words">{m.content}</div>
                        </div>
                        <div className="mt-0.5 pr-1 text-right text-[9.5px] text-muted">{formatTime(m.createdAt)}</div>
                      </div>
                    </div>
                  )
                }
                return (
                  <div key={m.id} className="flex justify-start">
                    <div className="max-w-[84%]">
                      <div className="rounded-2xl rounded-bl-md border border-black/[0.06] bg-white px-3.5 py-2.5 shadow-[0_2px_8px_rgba(17,38,52,0.04)]">
                        <div className="jp-text whitespace-pre-wrap break-words text-[13.5px] leading-[1.8]">{m.content}</div>
                        {m.status !== 'Completed' && (
                          <div className="mt-1.5 flex items-center gap-1.5 text-[10.5px]">
                            <span
                              className={`rounded-full px-1.5 py-px font-medium ${
                                m.status === 'Stopped' ? 'bg-black/[0.05] text-ink-soft' : 'bg-danger/10 text-danger'
                              }`}
                            >
                              {m.status === 'Stopped' ? '已停止 · 文本已保留' : '生成失败'}
                            </span>
                            {m.error && <span className="min-w-0 break-words text-danger/85">{m.error}</span>}
                          </div>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-1 pl-1 text-[9.5px] text-muted">
                        <span>{formatTime(m.createdAt)}</span>
                        <span className="opacity-50">·</span>
                        <button
                          type="button"
                          className="icon-btn h-5 w-5 rounded-md"
                          title="复制"
                          aria-label="复制回复"
                          onClick={() => copyMessage(m)}
                        >
                          {copiedId === m.id ? <Check size={11} className="text-ok" /> : <Copy size={11} />}
                        </button>
                        <button
                          type="button"
                          className="icon-btn h-5 w-5 rounded-md"
                          title="朗读"
                          aria-label="朗读回复"
                          disabled={!m.content.trim()}
                          onClick={() => speakMessage(m)}
                        >
                          <Volume2 size={11} />
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}

              {pendingUser && showStreamingHere && (
                <>
                  <div className="flex justify-end">
                    <div className="max-w-[78%] rounded-2xl rounded-br-md bg-accent px-3.5 py-2 text-[13px] leading-relaxed text-white shadow-[0_3px_10px_rgba(41,91,107,0.18)]">
                      <div className="whitespace-pre-wrap break-words">{pendingUser}</div>
                    </div>
                  </div>
                  <div className="flex justify-start">
                    <div className="max-w-[84%]">
                      <div className="rounded-2xl rounded-bl-md border border-black/[0.06] bg-white px-3.5 py-2.5 shadow-[0_2px_8px_rgba(17,38,52,0.04)]">
                        {streamText ? (
                          <div className="jp-text whitespace-pre-wrap break-words text-[13.5px] leading-[1.8]">
                            {streamText}
                            <span className="ml-0.5 inline-block h-[0.95em] w-[2px] translate-y-[2px] animate-pulse rounded-full bg-accent/70 align-middle" />
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 text-[12px] text-muted">
                            <Loader2 size={13} className="spin" />
                            {streamMode === 'translate' ? '正在翻译…' : '雪乃正在思考…'}
                          </div>
                        )}
                      </div>
                      <div className="mt-1 pl-1 text-[9.5px] text-muted">生成中 · 可随时停止，已生成的文字会保留</div>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
          <div ref={bottomRef} />
        </div>

        <div className="border-t border-black/[0.05] px-3.5 pb-3 pt-2.5">
          <div className="flex items-end gap-2 rounded-2xl border border-black/[0.08] bg-white px-3 py-2 shadow-[inset_0_1px_2px_rgba(17,38,52,0.03)] focus-within:border-accent/50 focus-within:ring-2 focus-within:ring-accent/10">
            <textarea
              ref={textareaRef}
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              onCompositionStart={() => {
                composingRef.current = true
                setComposing(true)
              }}
              onCompositionEnd={() => {
                composingRef.current = false
                setComposing(false)
              }}
              placeholder={mode === 'translate' ? '输入中文或日文，雪乃会译成常体日语…' : '对雪乃说点什么…'}
              aria-label="对话输入"
              spellCheck={false}
              className="max-h-[120px] min-h-[40px] flex-1 resize-none bg-transparent py-1 text-[13px] leading-relaxed text-ink outline-none placeholder:text-muted/90"
            />
            {streamingId ? (
              <button
                type="button"
                className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-danger/10 text-danger transition-colors hover:bg-danger/15"
                title="停止生成（保留已生成文字）"
                aria-label="停止生成"
                onClick={stop}
              >
                <Square size={12} fill="currentColor" />
              </button>
            ) : (
              <button
                type="button"
                className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-white shadow-[0_4px_12px_rgba(41,91,107,0.28)] transition-all hover:bg-accent-strong active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                disabled={!input.trim()}
                title="发送"
                aria-label="发送"
                onClick={() => send().catch(() => undefined)}
              >
                <ArrowUp size={16} strokeWidth={2.4} />
              </button>
            )}
          </div>
          <div className="mt-1.5 flex items-center justify-between px-1 text-[10px] text-muted">
            <span>Enter 发送 · Shift+Enter 换行</span>
            <span>{mode === 'translate' ? '翻译模式：不带上下文，输出常体日语' : '对话模式：携带上下文、关系语气与长期记忆'}</span>
          </div>
        </div>
      </section>
    </div>
  )
}
