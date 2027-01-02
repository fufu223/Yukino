import { Application, Container, Graphics, ImageSource, Rectangle, Sprite, Texture } from 'pixi8'
import { atlasUrl, getForm, idleAtlasUrl } from '../data/catalog'
import type { AnimationManifest, AnimationName, FormManifest, PetAction, PetExpression } from '../lib/types'
import { IDENTITY_PHYSICS, type IPetRenderer, type IPetRendererExtras, type PhysicsTransform } from './IPetRenderer'
import { poseAt, type ChoreoPose } from './PetChoreography'

const MAX_CACHE = 2
const MASK_DIVISOR = 4
const HEAD_RATIO = 0.44

interface FormEntry {
  id: string
  form: FormManifest
  baseTexture: Texture
  frames: Map<string, Texture>
  mask: { width: number; height: number; alpha: Uint8Array } | null
  maskSpace: 'idle' | 'full' | null
  fullReady: boolean
  fullPending: boolean
  lastUsed: number
  url: string
}

type ParticleKind = 'snow' | 'star' | 'mote' | 'exclaim' | 'anger'

interface Particle {
  kind: ParticleKind
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
  size: number
  rot: number
  vr: number
  color: number
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`failed to load atlas: ${url}`))
    img.src = url
  })
}

async function fetchAtlas(url: string): Promise<{ image: ImageBitmap | HTMLImageElement; fetchMs: number; decodeMs: number }> {
  const t0 = performance.now()
  if (typeof createImageBitmap === 'function' && typeof fetch === 'function') {
    try {
      const response = await fetch(url)
      if (response.ok) {
        const blob = await response.blob()
        const t1 = performance.now()
        const image = await createImageBitmap(blob)
        return { image, fetchMs: t1 - t0, decodeMs: performance.now() - t1 }
      }
    } catch {
      // fall through to <img>
    }
  }
  const t1 = performance.now()
  const image = await loadImageElement(url)
  return { image, fetchMs: t1 - t0, decodeMs: performance.now() - t1 }
}

function buildAlphaMask(image: ImageBitmap | HTMLImageElement, width: number, height: number): FormEntry['mask'] {
  try {
    const w = Math.max(1, Math.floor(width / MASK_DIVISOR))
    const h = Math.max(1, Math.floor(height / MASK_DIVISOR))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.imageSmoothingEnabled = true
    ctx.drawImage(image as CanvasImageSource, 0, 0, w, h)
    const data = ctx.getImageData(0, 0, w, h).data
    const alpha = new Uint8Array(w * h)
    for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3]
    return { width: w, height: h, alpha }
  } catch {
    return null
  }
}

/**
 * P1 renderer: 10 outfits packed as WebP atlases, rendered with PixiJS 8.
 * LRU keeps at most 2 outfits resident; switching to a cached outfit is an
 * immediate texture swap (no network/decode, well under 50ms).
 */
export class PixiSpriteRenderer implements IPetRenderer, IPetRendererExtras {
  readonly kind = 'sprite' as const

  private app: Application | null = null
  private world: Container | null = null
  private sprite: Sprite | null = null
  private fx: Graphics | null = null
  private resizeObserver: ResizeObserver | null = null
  private cache = new Map<string, FormEntry>()
  private current: FormEntry | null = null
  private loadToken = 0

  private mounted = false
  private paused = false
  private disposed = false
  private reducedMotion = false
  private tickHandler: (() => void) | null = null

  private action: PetAction = 'Idle'
  private actionStartMs = 0
  private actionDurationMs: number | undefined
  private lastPose: ChoreoPose = { animation: 'idle', frameIndex: 0, offsetX: 0, offsetY: 0, flipX: false, extraScale: 1 }
  private physics: PhysicsTransform = { ...IDENTITY_PHYSICS }
  private gazeTargetX = 0
  private gazeTargetY = 0
  private gazeX = 0
  private gazeY = 0
  private lipSync = 0
  private expression: PetExpression = 'neutral'
  private effect: 'blush' | 'focus' | 'none' = 'none'
  private effectStrength = 0

  private layout = { stageW: 180, stageH: 200, fitW: 180, fitH: 195, offsetX: 0, offsetY: 5, pivotX: 90, pivotY: 5 + 195 * 0.976 }
  private particles: Particle[] = []
  private lastFrameMs = 0
  private lastSnowSpawn = 0
  private lastStarSpawn = 0
  private lastMoteSpawn = 0
  private lastSwapMs = 0
  private lastLoadMs = 0
  private lastFetchMs = 0
  private lastDecodeMs = 0
  private lastFramesMs = 0
  private lastMaskMs = 0
  private lastFullLoadMs = 0
  private frameCount = 0

  async mount(container: HTMLElement): Promise<void> {
    if (this.mounted) return
    const app = new Application()
    const rect = container.getBoundingClientRect()
    const width = Math.max(1, Math.round(rect.width || 180))
    const height = Math.max(1, Math.round(rect.height || 200))
    await app.init({
      width,
      height,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(3, window.devicePixelRatio || 1),
      preference: 'webgl',
      powerPreference: 'high-performance',
      hello: false,
    })
    if (this.disposed) {
      app.destroy(true)
      return
    }
    this.app = app
    app.canvas.style.width = '100%'
    app.canvas.style.height = '100%'
    app.canvas.style.display = 'block'
    container.appendChild(app.canvas)

    const stageRoot = new Container()
    stageRoot.sortableChildren = false
    const world = new Container()
    const sprite = new Sprite()
    sprite.anchor.set(0.5, 0.976)
    const fx = new Graphics()
    fx.zIndex = 10
    world.addChild(sprite)
    stageRoot.addChild(world)
    stageRoot.addChild(fx)
    app.stage.addChild(stageRoot)

    this.world = world
    this.sprite = sprite
    this.fx = fx
    this.mounted = true
    this.recomputeLayout(width, height)

    this.resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (!entry || !this.app) return
      const w = Math.max(1, Math.round(entry.contentRect.width))
      const h = Math.max(1, Math.round(entry.contentRect.height))
      this.app.renderer.resize(w, h)
      this.recomputeLayout(w, h)
    })
    this.resizeObserver.observe(container)

    this.tickHandler = () => this.frame()
    app.ticker.add(this.tickHandler)
    this.lastFrameMs = performance.now()
    if (this.paused) app.ticker.stop()
  }

  private recomputeLayout(stageW: number, stageH: number): void {
    const aspect = 384 / 416
    let fitW = stageW
    let fitH = fitW / aspect
    if (fitH > stageH) {
      fitH = stageH
      fitW = fitH * aspect
    }
    const offsetX = (stageW - fitW) / 2
    const offsetY = stageH - fitH
    this.layout = {
      stageW,
      stageH,
      fitW,
      fitH,
      offsetX,
      offsetY,
      pivotX: stageW / 2,
      pivotY: offsetY + fitH * 0.976,
    }
    if (this.sprite) {
      const s = this.layout.fitW / 384
      this.sprite.scale.set(s, s)
    }
  }

  async loadModel(modelId: string): Promise<void> {
    const form = getForm(modelId)
    if (!form) throw new Error(`未知服装形态：${modelId}`)
    const started = performance.now()
    const token = ++this.loadToken
    const now = performance.now()

    const cached = this.cache.get(modelId)
    if (cached) {
      cached.lastUsed = now
      this.applyEntry(cached)
      if (!cached.fullReady) void this.upgradeToFull(cached)
      this.lastSwapMs = performance.now() - started
      return
    }

    const entry = await this.buildIdleEntry(modelId, form)
    if (token !== this.loadToken || this.disposed) {
      this.destroyEntry(entry)
      return
    }
    this.cache.set(modelId, entry)
    this.evictIfNeeded(modelId)
    this.applyEntry(entry)
    this.lastLoadMs = performance.now() - started
    this.lastSwapMs = this.lastLoadMs
    void this.upgradeToFull(entry)
  }

  /**
   * Optional warm-up used by the wardrobe hover preview: loads an outfit into
   * the 2-slot LRU without switching, so clicking it becomes an instant swap.
   */
  async prefetchModel(modelId: string): Promise<void> {
    if (!this.current || this.disposed) return
    if (modelId === this.current.id) return
    const existing = this.cache.get(modelId)
    if (existing) {
      existing.lastUsed = performance.now()
      if (!existing.fullReady) void this.upgradeToFull(existing)
      return
    }
    const form = getForm(modelId)
    if (!form) return
    try {
      const entry = await this.buildIdleEntry(modelId, form)
      if (this.disposed) {
        this.destroyEntry(entry)
        return
      }
      const raced = this.cache.get(modelId)
      if (raced) {
        this.destroyEntry(entry)
        raced.lastUsed = performance.now()
        if (!raced.fullReady) void this.upgradeToFull(raced)
        return
      }
      this.cache.set(modelId, entry)
      this.evictIfNeeded(this.current?.id ?? modelId)
      void this.upgradeToFull(entry)
    } catch {
      // Prefetch failures are silent; the click path will surface real errors.
    }
  }

  private destroyEntry(entry: FormEntry): void {
    for (const tex of entry.frames.values()) tex.destroy(false)
    entry.frames.clear()
    entry.baseTexture.destroy(true)
  }

  /** Build the lightweight idle-only atlas entry used for <50ms swaps. */
  private async buildIdleEntry(modelId: string, form: FormManifest): Promise<FormEntry> {
    const url = idleAtlasUrl(modelId)
    const { image, fetchMs, decodeMs } = await fetchAtlas(url)
    const t0 = performance.now()
    const source = new ImageSource({ resource: image })
    const baseTexture = new Texture({ source })
    const frames = new Map<string, Texture>()
    for (let i = 0; i < form.idle.frameCount; i++) {
      const rect = form.idle.frames[i]
      frames.set(
        `idle_${i}`,
        new Texture({ source: baseTexture.source, frame: new Rectangle(rect.x, rect.y, rect.w, rect.h) }),
      )
    }
    const mask = buildAlphaMask(image, form.idle.size.w, form.idle.size.h)
    this.lastFetchMs = fetchMs
    this.lastDecodeMs = decodeMs
    this.lastFramesMs = performance.now() - t0
    return {
      id: modelId,
      form,
      baseTexture,
      frames,
      mask,
      maskSpace: mask ? 'idle' : null,
      fullReady: false,
      fullPending: false,
      lastUsed: performance.now(),
      url,
    }
  }

  /** Stream the full animation atlas in the background and hot-swap textures. */
  private async upgradeToFull(entry: FormEntry): Promise<void> {
    if (entry.fullReady || entry.fullPending || this.disposed) return
    entry.fullPending = true
    const started = performance.now()
    try {
      const form = entry.form
      const { image } = await fetchAtlas(atlasUrl(entry.id))
      if (this.disposed) return
      const source = new ImageSource({ resource: image })
      const baseTexture = new Texture({ source })
      const frames = new Map<string, Texture>()
      for (const [animName, anim] of Object.entries(form.animations)) {
        for (let i = 0; i < anim.frameCount; i++) {
          const rect = anim.frames[i]
          frames.set(
            `${animName}_${i}`,
            new Texture({ source: baseTexture.source, frame: new Rectangle(rect.x, rect.y, rect.w, rect.h) }),
          )
        }
      }
      // If the entry was evicted while loading, discard the new textures.
      if (this.cache.get(entry.id) !== entry) {
        for (const tex of frames.values()) tex.destroy(false)
        baseTexture.destroy(true)
        return
      }
      const oldBase = entry.baseTexture
      const oldFrames = entry.frames
      entry.baseTexture = baseTexture
      entry.frames = frames
      entry.mask = null
      entry.maskSpace = null
      entry.fullReady = true
      for (const tex of oldFrames.values()) tex.destroy(false)
      oldBase.destroy(true)
      this.lastFullLoadMs = performance.now() - started
      if (this.current === entry) this.updateSpriteTexture()
      // Full-resolution alpha mask (deferred; the ellipse fallback covers the gap).
      window.setTimeout(() => {
        if (this.disposed || this.cache.get(entry.id) !== entry) return
        const m0 = performance.now()
        entry.mask = buildAlphaMask(image, form.atlasSize.w, form.atlasSize.h)
        entry.maskSpace = entry.mask ? 'full' : null
        this.lastMaskMs = performance.now() - m0
      }, 0)
    } catch {
      // Keep the idle atlas usable if the full atlas fails to load.
    } finally {
      entry.fullPending = false
    }
  }

  private evictIfNeeded(keepId: string): void {
    while (this.cache.size > MAX_CACHE) {
      let victim: FormEntry | null = null
      for (const entry of this.cache.values()) {
        if (entry.id === keepId || entry.id === this.current?.id) continue
        if (!victim || entry.lastUsed < victim.lastUsed) victim = entry
      }
      if (!victim) break
      this.cache.delete(victim.id)
      this.destroyEntry(victim)
    }
  }

  private applyEntry(entry: FormEntry): void {
    this.current = entry
    entry.lastUsed = performance.now()
    this.particles = []
    this.frameCount = 0
    this.actionStartMs = performance.now()
    this.updateSpriteTexture()
  }

  private lookupAnim = (name: AnimationName): AnimationManifest | undefined => {
    return this.current?.form.animations[name]
  }

  private updateSpriteTexture(): void {
    if (!this.sprite || !this.current) return
    const anim = this.lastPose.animation
    const manifestAnim = this.current.form.animations[anim] ?? this.current.form.animations.idle
    if (!manifestAnim) return
    const idx = Math.max(0, Math.min(manifestAnim.frameCount - 1, this.lastPose.frameIndex))
    const idleCount = this.current.form.idle.frameCount
    const tex =
      this.current.frames.get(`${anim}_${idx}`) ??
      this.current.frames.get(`idle_${Math.min(idx, idleCount - 1)}`) ??
      this.current.frames.get('idle_0')
    if (tex && this.sprite.texture !== tex) this.sprite.texture = tex
  }

  setAction(action: PetAction, durationMs?: number): void {
    const now = performance.now()
    this.action = action
    this.actionStartMs = now
    this.actionDurationMs = durationMs
    if (action === 'Surprise') this.spawnBurst('exclaim', 3)
    if (action === 'Annoyed') this.spawnBurst('anger', 4)
    if (action === 'HeadPat') this.spawnBurst('star', 3)
  }

  setExpression(expr: PetExpression): void {
    this.expression = expr
  }

  setGaze(normX: number, normY: number): void {
    this.gazeTargetX = Math.max(-1, Math.min(1, normX))
    this.gazeTargetY = Math.max(-1, Math.min(1, normY))
  }

  setLipSync(rms: number): void {
    this.lipSync = Math.max(0, Math.min(1, rms))
  }

  setPhysics(state: PhysicsTransform): void {
    this.physics = state
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return
    this.paused = paused
    if (!this.app) return
    if (paused) this.app.ticker.stop()
    else {
      this.lastFrameMs = performance.now()
      this.app.ticker.start()
    }
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced
    if (reduced) this.particles = []
  }

  setEffect(name: 'blush' | 'focus' | 'none', strength = 1): void {
    this.effectStrength = Math.max(0, Math.min(1, strength))
  }

  getAspectRatio(): number {
    return 384 / 416
  }

  getDebugState(): Record<string, unknown> {
    return {
      kind: this.kind,
      currentForm: this.current?.id ?? null,
      cachedForms: [...this.cache.keys()],
      lastSwapMs: this.lastSwapMs,
      lastLoadMs: this.lastLoadMs,
      lastFetchMs: this.lastFetchMs,
      lastDecodeMs: this.lastDecodeMs,
      lastFramesMs: this.lastFramesMs,
      lastMaskMs: this.lastMaskMs,
      lastFullLoadMs: this.lastFullLoadMs,
      fullReady: this.current?.fullReady ?? false,
      paused: this.paused,
      frameCount: this.frameCount,
      particles: this.particles.length,
      reducedMotion: this.reducedMotion,
    }
  }

  // ---------------- frame loop ----------------
  private frame(): void {
    if (!this.app || !this.current || !this.world || !this.sprite) return
    const now = performance.now()
    const dtMs = Math.min(80, Math.max(0, now - this.lastFrameMs))
    this.lastFrameMs = now
    this.frameCount++

    // Smooth gaze
    const gazeLerp = 1 - Math.exp(-dtMs / 110)
    this.gazeX += (this.gazeTargetX - this.gazeX) * gazeLerp
    this.gazeY += (this.gazeTargetY - this.gazeY) * gazeLerp

    const pose = poseAt({
      action: this.action,
      elapsedMs: now - this.actionStartMs,
      durationMs: this.actionDurationMs,
      lookup: this.lookupAnim,
    })
    this.lastPose = pose
    this.updateSpriteTexture()

    const p = this.physics
    const reduced = this.reducedMotion
    const gazeTilt = reduced ? 0 : this.gazeX * 2.2
    const gazeShift = reduced ? 0 : this.gazeX * 1.6
    const gazeDrop = reduced ? 0 : this.gazeY * 0.8
    const lipScale = 1 + this.lipSync * 0.006

    this.world.position.set(this.layout.pivotX + p.offsetX + pose.offsetX + gazeShift, this.layout.pivotY + p.offsetY + pose.offsetY + gazeDrop)
    this.world.rotation = ((p.angle + gazeTilt) * Math.PI) / 180
    const sx = p.scaleX * pose.extraScale * lipScale
    const sy = p.scaleY * p.breathScale * pose.extraScale
    this.world.scale.set(sx, sy)
    const flip = pose.flipX !== p.flipX
    const baseScale = this.layout.fitW / 384
    this.sprite.scale.set(flip ? -baseScale : baseScale, baseScale)

    this.updateParticles(dtMs, now, pose)
    this.drawParticles()
    void pose
  }

  private headPoint(): { x: number; y: number } {
    return {
      x: this.layout.pivotX,
      y: this.layout.pivotY - this.layout.fitH * 0.78,
    }
  }

  private spawnBurst(kind: 'exclaim' | 'anger' | 'star', count: number): void {
    if (this.reducedMotion) return
    const head = this.headPoint()
    for (let i = 0; i < count; i++) {
      const spread = (i - (count - 1) / 2) * 14
      this.particles.push({
        kind,
        x: head.x + spread + (Math.random() - 0.5) * 6,
        y: head.y - 8 - Math.random() * 8,
        vx: kind === 'exclaim' ? (Math.random() - 0.5) * 8 : (Math.random() - 0.5) * 14,
        vy: kind === 'anger' ? -8 - Math.random() * 6 : -18 - Math.random() * 12,
        life: 0,
        maxLife: kind === 'exclaim' ? 620 : kind === 'anger' ? 520 : 700,
        size: kind === 'exclaim' ? 9 : kind === 'anger' ? 7 : 5,
        rot: (Math.random() - 0.5) * 0.4,
        vr: (Math.random() - 0.5) * 2,
        color: kind === 'exclaim' ? 0xb8935a : kind === 'anger' ? 0xc96f84 : 0xf6e6b8,
      })
    }
    if (this.particles.length > 32) this.particles.splice(0, this.particles.length - 32)
  }

  private updateParticles(dtMs: number, now: number, pose: ChoreoPose): void {
    const dt = dtMs / 1000
    for (const p of this.particles) {
      p.life += dtMs
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.rot += p.vr * dt
      if (p.kind === 'snow') {
        p.x += Math.sin((p.life + p.y) / 420) * 5 * dt
      }
      if (p.kind === 'mote') {
        p.vy -= 3 * dt
      }
    }
    this.particles = this.particles.filter((p) => p.life < p.maxLife)

    if (this.reducedMotion) return
    const form = this.current?.form
    if (!form) return

    // Winter outfits: a few slow snowflakes.
    if (form.snow && this.particles.filter((p) => p.kind === 'snow').length < 9 && now - this.lastSnowSpawn > 420) {
      this.lastSnowSpawn = now
      this.particles.push({
        kind: 'snow',
        x: Math.random() * this.layout.stageW,
        y: -4,
        vx: (Math.random() - 0.5) * 6,
        vy: 12 + Math.random() * 10,
        life: 0,
        maxLife: 6200 + Math.random() * 2200,
        size: 1.4 + Math.random() * 1.6,
        rot: 0,
        vr: 0,
        color: 0xffffff,
      })
    }

    const head = this.headPoint()
    const blush = this.effect === 'blush' || this.expression === 'blush' || this.action === 'HeadPat'
    if (blush && now - this.lastStarSpawn > 190) {
      this.lastStarSpawn = now
      if (this.particles.filter((p) => p.kind === 'star').length < 8) {
        this.particles.push({
          kind: 'star',
          x: head.x + (Math.random() - 0.5) * this.layout.fitW * 0.55,
          y: head.y + (Math.random() - 0.5) * this.layout.fitH * 0.16,
          vx: (Math.random() - 0.5) * 8,
          vy: -6 - Math.random() * 8,
          life: 0,
          maxLife: 900 + Math.random() * 500,
          size: (4 + Math.random() * 3.5) * (this.effect === 'blush' ? 0.75 + this.effectStrength * 0.35 : 1),
          rot: Math.random() * Math.PI,
          vr: (Math.random() - 0.5) * 2.4,
          color: 0xf3d9a4,
        })
      }
    }

    if (this.effect === 'focus' && now - this.lastMoteSpawn > 360) {
      this.lastMoteSpawn = now
      if (this.particles.filter((p) => p.kind === 'mote').length < 7) {
        this.particles.push({
          kind: 'mote',
          x: this.layout.pivotX + (Math.random() - 0.5) * this.layout.fitW * 0.7,
          y: this.layout.pivotY - 6 - Math.random() * 14,
          vx: (Math.random() - 0.5) * 5,
          vy: -8 - Math.random() * 6,
          life: 0,
          maxLife: 1700 + Math.random() * 800,
          size: 1.6 + Math.random() * 1.6,
          rot: 0,
          vr: 0,
          color: 0x7fa9b4,
        })
      }
    }
    void pose
  }

  private drawParticles(): void {
    const fx = this.fx
    if (!fx) return
    fx.clear()
    for (const p of this.particles) {
      const t = p.life / p.maxLife
      const alpha = p.kind === 'snow' ? Math.min(1, t * 4) * (1 - t) * 0.75 : Math.sin(Math.min(1, t) * Math.PI) * 0.9
      if (alpha <= 0.01) continue
      if (p.kind === 'snow') {
        fx.circle(p.x, p.y, p.size).fill({ color: p.color, alpha })
      } else if (p.kind === 'star') {
        this.drawStar(fx, p.x, p.y, p.size, p.rot, alpha)
      } else if (p.kind === 'mote') {
        fx.circle(p.x, p.y, p.size).fill({ color: p.color, alpha })
        fx.circle(p.x, p.y, p.size * 2.2).fill({ color: p.color, alpha: alpha * 0.18 })
      } else if (p.kind === 'exclaim') {
        fx.roundRect(p.x - 1.3, p.y - p.size, 2.6, p.size * 0.72, 1.3).fill({ color: p.color, alpha })
        fx.circle(p.x, p.y + 1.5, 1.5).fill({ color: p.color, alpha })
      } else if (p.kind === 'anger') {
        fx.moveTo(p.x - p.size, p.y - p.size)
          .lineTo(p.x + p.size, p.y + p.size)
          .stroke({ color: p.color, alpha, width: 1.8 })
        fx.moveTo(p.x + p.size, p.y - p.size)
          .lineTo(p.x - p.size, p.y + p.size)
          .stroke({ color: p.color, alpha, width: 1.8 })
      }
    }
  }

  private drawStar(g: Graphics, x: number, y: number, size: number, rot: number, alpha: number): void {
    const points: number[] = []
    for (let i = 0; i < 8; i++) {
      const angle = rot + (i * Math.PI) / 4
      const r = i % 2 === 0 ? size : size * 0.28
      points.push(x + Math.cos(angle) * r, y + Math.sin(angle) * r)
    }
    g.poly(points).fill({ color: 0xf3d9a4, alpha })
  }

  // ---------------- hit testing ----------------
  hitTest(localX: number, localY: number): 'none' | 'head' | 'body' {
    const entry = this.current
    if (!entry || !this.layout.fitW) return 'none'
    // Account for the physics/gaze offsets approximately; hit testing is
    // forgiving and works even while the sprite is slightly tilted.
    const { offsetX, offsetY, fitW, fitH } = this.layout
    const flip = this.lastPose.flipX !== this.physics.flipX
    let nx = (localX - offsetX) / fitW
    if (flip) nx = 1 - nx
    const ny = (localY - offsetY) / fitH
    if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return 'none'
    const frameX = nx * 384
    const frameY = ny * 416

    let opaque: boolean | null = null
    const anim = this.lastPose.animation
    const animManifest = entry.form.animations[anim] ?? entry.form.animations.idle
    let frame: { x: number; y: number; w: number; h: number } | undefined
    if (entry.maskSpace === 'full') {
      frame = animManifest?.frames[Math.min(this.lastPose.frameIndex, animManifest.frameCount - 1)]
    } else if (entry.maskSpace === 'idle' && anim === 'idle') {
      frame = entry.form.idle.frames[Math.min(this.lastPose.frameIndex, entry.form.idle.frameCount - 1)]
    }
    if (frame && entry.mask) {
      const mx = Math.floor((frame.x + frameX) / MASK_DIVISOR)
      const my = Math.floor((frame.y + frameY) / MASK_DIVISOR)
      if (mx >= 0 && my >= 0 && mx < entry.mask.width && my < entry.mask.height) {
        opaque = entry.mask.alpha[my * entry.mask.width + mx] > 24
      }
    }
    if (opaque === null) {
      // Fallback silhouette: head ellipse + body column.
      const head = ((frameX - 192) / 128) ** 2 + ((frameY - 120) / 112) ** 2 <= 1
      const body = Math.abs(frameX - 192) < 118 && frameY > 150 && frameY < 404
      opaque = head || body
    }
    if (!opaque) return 'none'
    const isHead = frameY < 416 * HEAD_RATIO && Math.abs(frameX - 192) < 155
    return isHead ? 'head' : 'body'
  }

  dispose(): void {
    this.disposed = true
    this.loadToken++
    this.resizeObserver?.disconnect()
    this.resizeObserver = null
    if (this.app) {
      if (this.tickHandler) this.app.ticker.remove(this.tickHandler)
      this.app.destroy(true, { children: true, texture: false })
      this.app = null
    }
    for (const entry of this.cache.values()) this.destroyEntry(entry)
    this.cache.clear()
    this.current = null
    this.sprite = null
    this.world = null
    this.fx = null
    this.particles = []
    this.mounted = false
  }
}
