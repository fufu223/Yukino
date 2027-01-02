import { invoke } from '@tauri-apps/api/core'
import { emit, listen, type UnlistenFn } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type {
  AiStreamPayload,
  AppSettings,
  BootstrapState,
  BubbleShowPayload,
  ChatMessage,
  ChatSession,
  CursorState,
  DockActionPayload,
  DockState,
  FocusState,
  FormChangedPayload,
  FullscreenState,
  HistoryPage,
  MemoryItem,
  OverlayLayout,
  PetCommandPayload,
  PetLayoutState,
  RelationshipEvent,
  RelationshipState,
  RuntimeStatus,
  SpeechFinishedPayload,
  SpeechLevelPayload,
  SpeechStartPayload,
  ToastPayload,
  TtsStatus,
  VoiceLine,
  WindowKind,
} from './types'

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export function currentWindowKind(): WindowKind {
  const fromQuery = new URLSearchParams(window.location.search).get('window')
  if (fromQuery === 'pet' || fromQuery === 'overlay' || fromQuery === 'quick-ask' || fromQuery === 'panel') {
    return fromQuery
  }
  if (isTauri()) {
    try {
      const label = getCurrentWindow().label
      if (label === 'pet' || label === 'overlay' || label === 'quick-ask' || label === 'panel') return label
    } catch {
      // fall through
    }
  }
  return 'panel'
}

export const EVENT = {
  cursor: 'cursor-state',
  layout: 'pet-layout',
  fullscreen: 'fullscreen-state',
  focus: 'focus-state',
  dock: 'dock-state',
  forceClickThrough: 'force-click-through',
  petCommand: 'pet-command',
  formChanged: 'form-changed',
  settingsUpdated: 'settings-updated',
  bubbleShow: 'bubble-show',
  speechStart: 'speech-start',
  speechLevel: 'speech-level',
  speechFinished: 'speech-finished',
  aiStream: 'ai-stream',
  toast: 'toast',
  ambientReminder: 'ambient-reminder',
  petDrag: 'pet-drag',
  petVisibility: 'pet-visibility',
  quickAskOpen: 'quick-ask-open',
  overlayCard: 'overlay-card',
  panelTab: 'panel-tab',
  ttsStatus: 'tts-status',
} as const

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) {
    throw new Error(`Tauri runtime unavailable (${cmd})`)
  }
  return invoke<T>(cmd, args)
}

export function onEvent<T>(event: string, handler: (payload: T) => void): Promise<UnlistenFn> {
  if (!isTauri()) return Promise.resolve(() => undefined)
  return listen<T>(event, (e) => handler(e.payload))
}

/** Broadcast a UI-only event to all windows (e.g. pet-dock-hover). */
export async function emitEvent<T>(event: string, payload: T): Promise<void> {
  if (!isTauri()) return
  await emit(event, payload)
}

// ---------------- bootstrap / settings ----------------
export const api = {
  bootstrap: () => call<BootstrapState>('bootstrap'),
  getSettings: () => call<AppSettings>('get_settings'),
  patchSettings: (patch: Record<string, unknown>) => call<AppSettings>('patch_settings', { patch }),
  setFormSelection: (formId: string, autoSwitch?: boolean, playLine = false) =>
    call<AppSettings>('set_form_selection', { formId, autoSwitch: autoSwitch ?? null, playLine }),
  setPetScale: (scale: number) => call<AppSettings>('set_pet_scale', { scale }),
  setForceClickThrough: (enabled: boolean) => call<AppSettings>('set_force_click_through', { enabled }),
  setOverlayInteractive: (interactive: boolean) => call<void>('set_overlay_interactive', { interactive }),
  setPetInteractive: (interactive: boolean) => call<void>('set_pet_interactive', { interactive }),
  startPetDrag: () => call<void>('start_pet_drag'),
  notifyPetClick: () => call<void>('notify_pet_click'),
  reportUserActivity: () => call<void>('report_user_activity'),
  recallPet: () => call<void>('recall_pet'),
  showPanel: (tab?: string) => call<void>('show_panel', { tab: tab ?? null }),
  hidePanel: () => call<void>('hide_panel'),
  showQuickAsk: () => call<void>('show_quick_ask'),
  hideQuickAsk: () => call<void>('hide_quick_ask'),
  getRuntimeStatus: () => call<RuntimeStatus>('get_runtime_status'),
  setAutostart: (enabled: boolean) => call<boolean>('set_autostart', { enabled }),
  dockAction: (payload: DockActionPayload) => call<void>('dock_action', { action: payload.action }),
  setOverlayCard: (card: 'none' | 'wardrobe') => call<void>('set_overlay_card', { card }),
  setPanelTab: (tab: string) => call<void>('set_panel_tab', { tab }),
  openPanelTab: (tab: string) => call<void>('open_panel_tab', { tab }),
  takePanelTab: () => call<string | null>('take_panel_tab'),
  importLive2dModel: (sourceDir: string) => call<string>('import_live2d_model', { sourceDir }),
  readModelFile: (path: string) => call<ArrayBuffer>('read_model_file', { path }),

  // ---------------- audio / speech ----------------
  playVoiceLine: (line: VoiceLine, silent = false) => call<void>('play_voice_line', { line, silent }),
  speakText: (text: string, source = 'tts', id?: string) =>
    call<string>('speak_text', { text, source, id: id ?? null }),
  stopSpeech: () => call<void>('stop_speech'),
  ttsStatus: () => call<TtsStatus>('tts_status'),
  ttsPrewarmForms: (formId: string) => call<void>('tts_prewarm_forms', { formId }),

  // ---------------- AI ----------------
  aiSend: (payload: {
    requestId: string
    input: string
    mode: 'chat' | 'translate'
    sessionId?: number | null
    speak: boolean
    surface: 'bubble' | 'panel'
  }) => call<void>('ai_send', payload),
  aiStop: (requestId: string) => call<void>('ai_stop', { requestId }),
  aiWarmup: () => call<string>('ai_warmup'),

  // ---------------- focus ----------------
  focusStart: (minutes: number) => call<FocusState>('focus_start', { minutes }),
  focusCancel: () => call<FocusState>('focus_cancel'),
  focusState: () => call<FocusState>('focus_state'),

  // ---------------- clipboard ----------------
  readClipboard: () => call<string>('read_clipboard'),
  writeClipboard: (text: string) => call<void>('write_clipboard', { text }),

  // ---------------- database ----------------
  dbListSessions: () => call<ChatSession[]>('db_list_sessions'),
  dbCreateSession: (title: string) => call<ChatSession>('db_create_session', { title }),
  dbRenameSession: (id: number, title: string) => call<void>('db_rename_session', { id, title }),
  dbDeleteSession: (id: number) => call<boolean>('db_delete_session', { id }),
  dbLoadPage: (sessionId: number, beforeId: number | null, count = 100) =>
    call<HistoryPage>('db_load_page', { sessionId, beforeId, count }),
  dbClearSession: (sessionId: number) => call<void>('db_clear_session', { sessionId }),
  dbGetMemories: () => call<MemoryItem[]>('db_get_memories'),
  dbAddMemory: (category: string, content: string, importance: number) =>
    call<MemoryItem>('db_add_memory', { category, content, importance }),
  dbDeleteMemory: (id: number) => call<boolean>('db_delete_memory', { id }),
  dbGetRelationship: () => call<RelationshipState>('db_get_relationship'),
  dbGetRelationshipEvents: (limit = 30) => call<RelationshipEvent[]>('db_get_relationship_events', { limit }),
  dbRecordInteraction: (eventType: string, description: string) =>
    call<RelationshipState>('db_record_interaction', { eventType, description }),
}

export type EventPayloads = {
  [EVENT.cursor]: CursorState
  [EVENT.layout]: PetLayoutState
  [EVENT.fullscreen]: FullscreenState
  [EVENT.focus]: FocusState
  [EVENT.dock]: DockState
  [EVENT.forceClickThrough]: { enabled: boolean }
  [EVENT.petCommand]: PetCommandPayload
  [EVENT.formChanged]: FormChangedPayload
  [EVENT.settingsUpdated]: AppSettings
  [EVENT.bubbleShow]: BubbleShowPayload
  [EVENT.speechStart]: SpeechStartPayload
  [EVENT.speechLevel]: SpeechLevelPayload
  [EVENT.speechFinished]: SpeechFinishedPayload
  [EVENT.aiStream]: AiStreamPayload
  [EVENT.toast]: ToastPayload
  [EVENT.ambientReminder]: { kind: 'late-night-code' | 'welcome-back' }
  [EVENT.petDrag]: { phase: 'start' | 'move' | 'end'; vx?: number; vy?: number; snappedEdge?: '' | 'left' | 'right' }
  [EVENT.petVisibility]: { visible: boolean }
  [EVENT.quickAskOpen]: Record<string, never>
  [EVENT.overlayCard]: { card: 'none' | 'wardrobe' }
  [EVENT.panelTab]: { tab: string }
  [EVENT.ttsStatus]: TtsStatus
}

export type OverlayLayoutPayload = OverlayLayout

export function onEventTyped<K extends keyof EventPayloads>(
  event: K,
  handler: (payload: EventPayloads[K]) => void,
): Promise<UnlistenFn> {
  return onEvent<EventPayloads[K]>(event, handler)
}

export function makeRequestId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10)
  return `${prefix}-${Date.now().toString(36)}-${rand}`
}

export type { ChatMessage }
