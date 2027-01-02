// Shared IPC contracts between the React windows and the Rust host.
// Rust structs serialize with PascalCase for settings (legacy compatibility)
// and camelCase for all v2 payloads.

export type WindowKind = 'pet' | 'overlay' | 'quick-ask' | 'panel'

export type PetFormId =
  | 'default'
  | 'summer_uniform'
  | 'winter_shirt'
  | 'sweater_vest'
  | 'twintail_dress'
  | 'apron'
  | 'burgundy_knit'
  | 'orange_tshirt'
  | 'tuxedo'
  | 'beret_date'

export type PetExpression = 'neutral' | 'smile' | 'blush' | 'surprised' | 'annoyed' | 'sleepy'

export type PetAction =
  | 'Idle'
  | 'Greet'
  | 'HeadPat'
  | 'Surprise'
  | 'Annoyed'
  | 'DragLeft'
  | 'DragRight'
  | 'Land'
  | 'Observe'
  | 'Happy'
  | 'Sleepy'
  | 'Think'
  | 'Done'
  | 'Stopped'
  | 'Failed'
  | 'WalkLeft'
  | 'WalkRight'
  | 'Wake'
  | 'Mutter'
  | 'ReadBook'
  | 'TeaBreak'
  | 'FocusDone'
  | 'Sigh'
  | 'HairTuck'
  | 'LookAway'
  | 'TurnPage'
  | 'Pondering'
  | 'Dozing'

export type AnimationName = 'idle' | 'thinking' | 'reading' | 'resting' | 'greet' | 'headpat' | 'happy' | 'walk'

export interface RubySegment {
  base: string
  reading: string
}

export interface VoiceLine {
  id?: string
  file: string
  action: string
  jp: string
  ruby: RubySegment[]
  cn: string
  formId?: string | null
  index?: number
  durationMs: number
}

export interface VoiceForm {
  id: PetFormId
  label: string
  description: string
  accent: string
  snow: boolean
  lines: VoiceLine[]
}

export interface VoiceCatalog {
  version: number
  counts: { recorded: number; formLines: number; forms: number }
  forms: VoiceForm[]
  lines: VoiceLine[]
}

export interface FrameRect {
  x: number
  y: number
  w: number
  h: number
}

export interface AnimationManifest {
  frameCount: number
  fps: number
  frames: FrameRect[]
  frameNames: string[]
}

export interface FormManifest {
  id: PetFormId
  label: string
  description: string
  accent: string
  snow: boolean
  atlas: string
  atlasJson: string
  /** Lightweight idle-only atlas used for <50ms first swap. */
  idle: {
    atlas: string
    size: { w: number; h: number }
    frameCount: number
    fps: number
    frames: FrameRect[]
    bytes: number
  }
  thumb: string
  frameWidth: number
  frameHeight: number
  frameCounts: Record<string, number>
  totalFrames: number
  atlasSize: { w: number; h: number }
  animations: Record<AnimationName, AnimationManifest>
  bytes: number
}

export interface PetManifest {
  schemaVersion: number
  pet: { id: string; displayName: string; frameWidth: number; frameHeight: number; aspectRatio: number }
  formOrder: PetFormId[]
  forms: FormManifest[]
  totals: { forms: number; frames: number; atlasBytes: number; atlasMB: number }
}

export interface AppSettings {
  ApiKey: string
  BaseUrl: string
  Model: string
  Temperature: number
  MaxTokens: number
  ContextMessages: number
  EnableStreaming: boolean
  Language: string
  TranslatorMode: boolean
  EnableVoice: boolean
  VoiceBaseUrl: string
  VoicePythonPath: string
  VoiceServerDir: string
  PetFormId: PetFormId
  AutoSwitchForm: boolean
  PetLeft?: number | null
  PetTop?: number | null
  PetScale: number
  FullscreenPolicy: 'hide' | 'clickthrough' | 'off'
  ClickThrough: boolean
  BilingualBubble: boolean
  ShowFurigana: boolean
  TtsProvider: 'auto' | 'edge' | 'sovits'
  AutoStart: boolean
  EnableAmbientContext: boolean
  PetDockedEdge: '' | 'left' | 'right'
  RendererMode: 'sprite' | 'live2d' | 'vrm'
  Live2DModelPath: string
  VrmModelPath: string
  VoiceVolume: number
  [key: string]: unknown
}

export interface OverlayLayout {
  x: number
  y: number
  width: number
  height: number
  scale: number
  logicalWidth: number
  logicalHeight: number
  anchorX: number
  anchorY: number
  anchorWidth: number
  anchorHeight: number
  petLeft: number
  petTop: number
  petWidth: number
  petHeight: number
  workLeft: number
  workTop: number
  workRight: number
  workBottom: number
}

export interface CursorState {
  screenX: number
  screenY: number
  petX: number
  petY: number
  overlayX: number
  overlayY: number
  dx: number
  dy: number
  normX: number
  normY: number
  distance: number
  insideGazeRadius: boolean
  leftButtonDown: boolean
  timestamp: number
}

export interface PetLayoutState {
  overlay: OverlayLayout
  petLogicalWidth: number
  petLogicalHeight: number
  scale: number
  dockedEdge: '' | 'left' | 'right'
  peeked: boolean
  forceClickThrough: boolean
  visible: boolean
  fullscreenActive: boolean
  fullscreenMode: 'hide' | 'clickthrough' | 'off'
  paused: boolean
  pauseReason: 'none' | 'fullscreen' | 'hidden' | 'locked'
  dragging: boolean
  formId: PetFormId
}

export interface FullscreenState {
  active: boolean
  mode: 'hide' | 'clickthrough' | 'off'
  locked: boolean
}

export interface FocusState {
  active: boolean
  durationSec: number
  remainingSec: number
  endsAtMs: number
  progress: number
  completed?: boolean
}

export interface DockState {
  edge: '' | 'left' | 'right'
  peeked: boolean
}

export interface SpeechStartPayload {
  id: string
  text: string
  ruby?: RubySegment[]
  cn?: string
  source: 'pet' | 'tts' | 'translate' | 'quick'
  provider?: string
  silent?: boolean
  durationMs?: number
  lineId?: string
  action?: string
  surface?: 'bubble' | 'panel'
  seq?: number
}

export interface SpeechLevelPayload {
  rms: number
  active: boolean
  id?: string
}

export interface SpeechFinishedPayload {
  id: string
  reason: 'finished' | 'interrupted' | 'error'
}

export interface BubbleShowPayload {
  line: VoiceLine
  provider?: string
  silent?: boolean
  source: 'pet'
  durationMs?: number
  speechId?: string
}

export type AiStreamKind = 'start' | 'token' | 'done' | 'error' | 'stopped'

export interface AiStreamPayload {
  requestId: string
  kind: AiStreamKind
  token?: string
  text?: string
  error?: string
  mode: 'chat' | 'translate'
  sessionId?: number
  speak: boolean
  surface: 'bubble' | 'panel'
  input?: string
  autoCopy?: boolean
}

export interface ToastPayload {
  id?: string
  kind: 'info' | 'success' | 'warning' | 'error'
  message: string
}

export interface DockActionPayload {
  action: 'headpat' | 'focus' | 'wardrobe' | 'ask' | 'mute' | 'clickthrough'
}

export interface PetCommandPayload {
  action: PetAction | 'RecallJump' | 'OpenQuickAsk' | 'ToggleMute' | 'OpenWardrobe' | 'EdgePeek' | 'EdgeRetract' | 'ForceClickThrough'
  durationMs?: number
  silent?: boolean
}

export interface FormChangedPayload {
  formId: PetFormId
  autoSwitch: boolean
  playLine?: boolean
}

export interface TtsStatus {
  provider: 'auto' | 'edge' | 'sovits'
  activeProvider: 'edge' | 'sovits' | 'none'
  sovitsRunning: boolean
  edgeReady: boolean
  message?: string
}

export interface ChatSession {
  id: number
  title: string
  createdAt: string
  updatedAt: string
}

export interface ChatMessage {
  id: number
  sessionId: number
  role: 'User' | 'Assistant'
  content: string
  createdAt: string
  status: 'Completed' | 'Stopped' | 'Failed'
  error: string
}

export interface HistoryPage {
  messages: ChatMessage[]
  hasMore: boolean
}

export interface MemoryItem {
  id: number
  category: 'UserInfo' | 'Preference' | 'Experience' | 'Relationship'
  content: string
  importance: number
  createdAt: string
  updatedAt: string
}

export interface RelationshipState {
  id: number
  familiarity: number
  trust: number
  closeness: number
  initiative: number
  stage: 'A' | 'B' | 'C' | 'D'
  updatedAt: string
}

export interface RelationshipEvent {
  id: number
  eventType: string
  description: string
  scoreChanges: string
  createdAt: string
}

export interface BootstrapState {
  settings: AppSettings
  layout: PetLayoutState
  tts: TtsStatus
  audioAvailable: boolean
  focus: FocusState
  sessionId: number
  version: string
  ambientCooldownMin: number
}

export interface RuntimeStatus {
  fullscreen: FullscreenState
  audioAvailable: boolean
  tts: TtsStatus
  autostartEnabled: boolean
  live2dModelExists: boolean
  vrmModelExists: boolean
}
