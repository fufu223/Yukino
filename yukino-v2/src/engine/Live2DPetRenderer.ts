import { convertFileSrc } from '@tauri-apps/api/core'
import type { PetAction, PetExpression } from '../lib/types'
import { IDENTITY_PHYSICS, type IPetRenderer, type IPetRendererExtras, type PhysicsTransform } from './IPetRenderer'

declare global {
  interface Window {
    Live2DCubismCore?: unknown
  }
}

const CORE_SCRIPT_URL = '/live2d/live2dcubismcore.min.js'

const EXPRESSION_NAMES: Record<PetExpression, string[]> = {
  neutral: ['neutral', 'f00', 'default'],
  smile: ['happy', 'smile', 'f01'],
  blush: ['blush', 'f02', 'happy'],
  surprised: ['surprised', 'f03'],
  annoyed: ['angry', 'annoyed', 'f04'],
  sleepy: ['sleepy', 'sorrow', 'f05'],
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[data-yukino-cubism-core="1"]`)
    if (existing && window.Live2DCubismCore) {
      resolve()
      return
    }
    const script = existing ?? document.createElement('script')
    script.dataset.yukinoCubismCore = '1'
    script.src = src
    script.async = true
    script.onload = () => {
      if (window.Live2DCubismCore) resolve()
      else reject(new Error('Live2D Core 脚本已加载但未暴露 window.Live2DCubismCore'))
    }
    script.onerror = () => reject(new Error(`无法加载 ${src}`))
    if (!existing) document.head.appendChild(script)
  })
}

async function ensureCubismCore(modelPath?: string): Promise<void> {
  if (typeof window !== 'undefined' && window.Live2DCubismCore) return
  const candidates: string[] = [CORE_SCRIPT_URL]
  if (modelPath) {
    const dir = modelPath.replace(/[\\/][^\\/]+$/, '')
    try {
      candidates.push(convertFileSrc(`${dir}\\live2dcubismcore.min.js`))
    } catch {
      // ignore
    }
  }
  let lastErr: unknown = null
  for (const url of candidates) {
    try {
      await loadScript(url)
      if (window.Live2DCubismCore) return
    } catch (err) {
      lastErr = err
    }
  }
  throw new Error(
    `缺少 Live2D Cubism Core（live2dcubismcore.min.js）。请将官方 Core 文件放到应用资源 public/live2d/ 或模型目录后重试。${lastErr ? ` (${String(lastErr)})` : ''}`,
  )
}

interface Live2DRuntime {
  PIXI: typeof import('pixi.js')
  app: any
  model: any
  internal: any
  world: any
  canvas: HTMLCanvasElement
  tickerHandler: () => void
  beforeUpdate: () => void
  fit: () => void
}

/**
 * P3 renderer: pixi-live2d-display 0.4 on an isolated PixiJS 6 instance
 * (PixiJS 8 powers the sprite renderer via the `pixi8` alias). Requires the
 * user-supplied Cubism Core script; missing core/model throws a friendly error
 * so the host can fall back to sprites.
 */
export class Live2DPetRenderer implements IPetRenderer, IPetRendererExtras {
  readonly kind = 'live2d' as const

  private rt: Live2DRuntime | null = null
  private observer: ResizeObserver | null = null
  private disposed = false
  private mounted = false
  private paused = false
  private reducedMotion = false
  private loadSeq = 0

  private action: PetAction = 'Idle'
  private actionStart = 0
  private expression: PetExpression = 'neutral'
  private gazeX = 0
  private gazeY = 0
  private gazeTargetX = 0
  private gazeTargetY = 0
  private lipTarget = 0
  private mouth = 0
  private physics: PhysicsTransform = { ...IDENTITY_PHYSICS }
  private lastTime = 0
  private lastHitRect = { x: 0, y: 0, w: 180, h: 200 }

  async mount(container: HTMLElement): Promise<void> {
    if (this.mounted) return
    await ensureCubismCore()
    const PIXI = await import('pixi.js')
    const cubism = await import('pixi-live2d-display/cubism4')
    if (this.disposed) return
    const Live2DModel = (cubism as any).Live2DModel
    Live2DModel.registerTicker(PIXI.Ticker)

    const rect = container.getBoundingClientRect()
    const width = Math.max(1, Math.round(rect.width || 180))
    const height = Math.max(1, Math.round(rect.height || 200))
    const canvas = document.createElement('canvas')
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.style.display = 'block'
    container.appendChild(canvas)

    const app = new PIXI.Application({
      view: canvas,
      width,
      height,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      powerPreference: 'high-performance',
    })
    const world = new PIXI.Container()
    app.stage.addChild(world)

    this.mounted = true
    const rt: Live2DRuntime = {
      PIXI,
      app,
      model: null,
      internal: null,
      world,
      canvas,
      tickerHandler: () => this.frame(),
      beforeUpdate: () => this.beforeModelUpdate(),
      fit: () => this.fitModel(),
    }
    this.rt = rt
    app.ticker.add(rt.tickerHandler)
    this.observer = new ResizeObserver((entries) => {
      const e = entries[0]
      if (!e || !this.rt) return
      const w = Math.max(1, Math.round(e.contentRect.width))
      const h = Math.max(1, Math.round(e.contentRect.height))
      this.rt.app.renderer.resize(w, h)
      this.fitModel()
    })
    this.observer.observe(container)
    this.lastTime = performance.now()
  }

  private fitModel(): void {
    const rt = this.rt
    if (!rt || !rt.model) return
    const w = rt.app.renderer.screen.width
    const h = rt.app.renderer.screen.height
    const iw = rt.internal?.width || 1
    const ih = rt.internal?.height || 1
    const scale = Math.min(w / iw, h / ih) * 0.96
    rt.model.anchor.set(0.5, 1)
    rt.model.position.set(0, 0)
    rt.model.scale.set(scale)
    rt.world.position.set(w / 2, h)
    this.lastHitRect = { x: w / 2 - (iw * scale) / 2, y: h - ih * scale, w: iw * scale, h: ih * scale }
  }

  async loadModel(path: string): Promise<void> {
    if (!this.rt) throw new Error('Live2D 渲染器尚未挂载')
    const trimmed = path.trim()
    if (!trimmed) throw new Error('未配置 Live2D 模型路径（model3.json）')
    const seq = ++this.loadSeq
    await ensureCubismCore(trimmed)
    if (this.disposed || seq !== this.loadSeq) return
    const cubism = await import('pixi-live2d-display/cubism4')
    const Live2DModel = (cubism as any).Live2DModel
    const MotionPreloadStrategy = (cubism as any).MotionPreloadStrategy
    let url: string
    try {
      url = convertFileSrc(trimmed)
    } catch {
      url = trimmed
    }
    const model = await Live2DModel.from(url, {
      autoUpdate: true,
      autoInteract: false,
      motionPreload: MotionPreloadStrategy?.IDLE,
    })
    if (this.disposed || seq !== this.loadSeq) {
      try {
        model.destroy()
      } catch {
        // ignore
      }
      return
    }
    const rt = this.rt
    if (rt.model) {
      try {
        rt.internal?.off?.('beforeModelUpdate', rt.beforeUpdate)
        rt.world.removeChild(rt.model)
        rt.model.destroy({ children: true, texture: true, baseTexture: true })
      } catch {
        // ignore
      }
    }
    rt.model = model
    rt.internal = model.internalModel
    rt.world.addChild(model)
    rt.internal?.on?.('beforeModelUpdate', rt.beforeUpdate)
    this.fitModel()
    this.action = 'Idle'
    this.actionStart = performance.now()
    this.mouth = 0
    this.lipTarget = 0
    this.applyExpression(this.expression)
  }

  private beforeModelUpdate(): void {
    const rt = this.rt
    if (!rt?.internal) return
    try {
      const core = rt.internal.coreModel
      const reduced = this.reducedMotion ? 0.35 : 1
      core.setParameterValueById('ParamMouthOpenY', Math.max(0, Math.min(1, this.mouth)))
      core.setParameterValueById('ParamAngleX', this.gazeX * 30 * reduced)
      core.setParameterValueById('ParamAngleY', -this.gazeY * 22 * reduced)
      core.setParameterValueById('ParamAngleZ', this.gazeX * 8 * reduced)
      core.setParameterValueById('ParamEyeBallX', this.gazeX * reduced)
      core.setParameterValueById('ParamEyeBallY', -this.gazeY * reduced)
    } catch {
      // Models without standard parameters are still rendered by motions.
    }
  }

  private frame(): void {
    const rt = this.rt
    if (!rt || !rt.model) return
    const now = performance.now()
    const dt = Math.min(0.08, Math.max(0.001, (now - this.lastTime) / 1000))
    this.lastTime = now
    const smooth = 1 - Math.exp(-dt / 0.09)
    this.gazeX += (this.gazeTargetX - this.gazeX) * smooth
    this.gazeY += (this.gazeTargetY - this.gazeY) * smooth
    this.mouth += (this.lipTarget - this.mouth) * (1 - Math.exp(-dt / 0.035))

    // Eye/head follow via the built-in focus controller (mapped to eyes/head).
    try {
      const b = rt.model.getBounds()
      rt.model.focus(b.x + b.width * (0.5 + 0.45 * this.gazeX), b.y + b.height * (0.42 + 0.3 * this.gazeY))
    } catch {
      // ignore models without focus areas
    }

    const p = this.physics
    const reduced = this.reducedMotion
    const t = (now - this.actionStart) / 1000
    let shakeX = 0
    let hop = 0
    let turnAway = false
    if (this.action === 'Surprise' && t < 0.3) hop = 0.06 * Math.sin(Math.PI * (t / 0.3)) * this.lastHitRect.h
    if (this.action === 'Annoyed') {
      if (t < 0.36) shakeX = 0.03 * Math.sin((2 * Math.PI * t) / 0.09) * (1 - t / 0.36) * this.lastHitRect.w
      else if (t < 1.1) turnAway = true
    }
    if (this.action === 'LookAway' && t < 2.2) turnAway = true

    const sx = (turnAway ? -1 : 1) * p.scaleX
    const sy = p.scaleY * p.breathScale
    rt.world.scale.set(sx, sy)
    rt.world.position.set(
      rt.app.renderer.screen.width / 2 + p.offsetX + shakeX,
      rt.app.renderer.screen.height + p.offsetY + hop,
    )
    rt.world.rotation = (((p.angle + (reduced ? 0 : this.gazeX * 2.2)) * Math.PI) / 180) * (turnAway ? -1 : 1)
  }

  private applyExpression(expr: PetExpression): void {
    const rt = this.rt
    if (!rt?.model) return
    const names = EXPRESSION_NAMES[expr] ?? EXPRESSION_NAMES.neutral
    for (const name of names) {
      try {
        const result = rt.model.expression(name)
        if (result && typeof result.then === 'function') {
          result.then((ok: boolean) => {
            if (ok) return
          }).catch(() => undefined)
          return
        }
        return
      } catch {
        // try next alias
      }
    }
  }

  private playActionMotion(action: PetAction): void {
    const rt = this.rt
    if (!rt?.model) return
    const groups: Partial<Record<PetAction, string[]>> = {
      Greet: ['Tap', 'TapBody', 'Greet'],
      Wake: ['Tap', 'TapBody'],
      HeadPat: ['Tap', 'TapBody', 'HeadPat'],
      Happy: ['Tap', 'Happy'],
      Done: ['Tap', 'Happy'],
      Surprise: ['Tap', 'TapBody', 'Surprise'],
      Annoyed: ['Tap', 'TapBody'],
    }
    const candidates = groups[action]
    if (!candidates) return
    const motionManager = rt.model.motionManager
    const definitions: any[] = motionManager?.definitions ?? []
    const available = new Set<string>(definitions.map((d) => String(d?.name ?? d?.Name ?? d)))
    for (const group of candidates) {
      if (available.size > 0 && !available.has(group)) continue
      try {
        const res = rt.model.motion(group)
        if (res && typeof res.then === 'function') res.catch(() => undefined)
        return
      } catch {
        // try next group
      }
    }
  }

  setAction(action: PetAction, durationMs?: number): void {
    this.action = action
    this.actionStart = performance.now()
    this.playActionMotion(action)
    const expr = action === 'HeadPat' ? 'blush' : action === 'Surprise' ? 'surprised' : action === 'Annoyed' ? 'annoyed' : action === 'Sleepy' ? 'sleepy' : action === 'Happy' || action === 'Done' || action === 'Greet' ? 'smile' : null
    if (expr) this.applyExpression(expr)
    void durationMs
  }

  setExpression(expr: PetExpression): void {
    this.expression = expr
    if (this.action === 'Idle' || this.action === 'Observe' || this.action === 'ReadBook') {
      this.applyExpression(expr)
    }
  }

  setGaze(normX: number, normY: number): void {
    this.gazeTargetX = Math.max(-1, Math.min(1, normX))
    this.gazeTargetY = Math.max(-1, Math.min(1, normY))
  }

  setLipSync(rms: number): void {
    this.lipTarget = Math.max(0, Math.min(1, rms))
  }

  setPhysics(state: PhysicsTransform): void {
    this.physics = state
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return
    this.paused = paused
    if (!this.rt) return
    try {
      if (paused) {
        this.rt.app.ticker.stop()
        this.rt.model.autoUpdate = false
      } else {
        this.lastTime = performance.now()
        this.rt.model.autoUpdate = true
        this.rt.app.ticker.start()
      }
    } catch {
      // ignore
    }
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced
  }

  setEffect(name: 'blush' | 'focus' | 'none', strength = 1): void {
    if (name === 'blush') this.applyExpression('blush')
    else if (name === 'focus') this.applyExpression('neutral')
    void strength
  }

  getAspectRatio(): number {
    return 384 / 416
  }

  hitTest(localX: number, localY: number): 'none' | 'head' | 'body' {
    const r = this.lastHitRect
    if (localX < r.x || localX > r.x + r.w || localY < r.y || localY > r.y + r.h) return 'none'
    const ny = (localY - r.y) / Math.max(1, r.h)
    const nx = (localX - r.x) / Math.max(1, r.w)
    if (ny < 0.44 && nx > 0.14 && nx < 0.86) return 'head'
    if (nx > 0.2 && nx < 0.8) return 'body'
    return 'none'
  }

  getDebugState(): Record<string, unknown> {
    return {
      kind: this.kind,
      loaded: Boolean(this.rt?.model),
      paused: this.paused,
      action: this.action,
      gaze: [this.gazeX, this.gazeY],
      mouth: this.mouth,
    }
  }

  dispose(): void {
    this.disposed = true
    this.loadSeq++
    this.observer?.disconnect()
    this.observer = null
    const rt = this.rt
    this.rt = null
    if (rt) {
      try {
        rt.app.ticker.remove(rt.tickerHandler)
        rt.internal?.off?.('beforeModelUpdate', rt.beforeUpdate)
        if (rt.model) {
          rt.world.removeChild(rt.model)
          rt.model.destroy({ children: true, texture: true, baseTexture: true })
        }
        rt.app.destroy(true, { children: true, texture: true, baseTexture: true })
      } catch {
        // ignore
      }
      if (rt.canvas.parentElement) rt.canvas.parentElement.removeChild(rt.canvas)
    }
    this.mounted = false
  }
}
