import { invoke } from '@tauri-apps/api/core'
import type { PetAction, PetExpression } from '../lib/types'
import { IDENTITY_PHYSICS, type IPetRenderer, type IPetRendererExtras, type PhysicsTransform } from './IPetRenderer'

type ThreeNS = typeof import('three')

interface VrmRuntime {
  THREE: ThreeNS
  vrm: any
  renderer: any
  scene: any
  camera: any
  root: any
  headNode: any
  baseHead: { x: number; y: number; z: number }
  lookTarget: any
  baseScale: number
  baseY: number
}

const EXPRESSION_PRESETS: Record<PetExpression, string> = {
  neutral: 'neutral',
  smile: 'happy',
  blush: 'happy',
  surprised: 'surprised',
  annoyed: 'angry',
  sleepy: 'sorrow',
}

const ACTION_EXPRESSION: Partial<Record<PetAction, PetExpression>> = {
  Greet: 'smile',
  Wake: 'smile',
  Happy: 'smile',
  Done: 'smile',
  HeadPat: 'blush',
  Surprise: 'surprised',
  Annoyed: 'annoyed',
  Sleepy: 'sleepy',
  Dozing: 'sleepy',
  Failed: 'annoyed',
  Observe: 'neutral',
  Think: 'neutral',
}

/**
 * P3 renderer: Three.js + @pixiv/three-vrm. Loads a user-provided .vrm via a
 * native byte-read command (no CORS / asset-protocol issues), drives 60fps
 * spring-bone/breathing updates, 30Hz gaze via lookAt + head yaw/pitch, and
 * 60Hz lip sync through the `aa` blend shape.
 */
export class VrmPetRenderer implements IPetRenderer, IPetRendererExtras {
  readonly kind = 'vrm' as const

  private rt: VrmRuntime | null = null
  private observer: ResizeObserver | null = null
  private canvas: HTMLCanvasElement | null = null
  private raf = 0
  private lastTime = 0
  private disposed = false
  private paused = false
  private reducedMotion = false
  private mounted = false
  private loading = false

  private action: PetAction = 'Idle'
  private actionStart = 0
  private actionDuration: number | undefined
  private expression: PetExpression = 'neutral'
  private effect: 'blush' | 'focus' | 'none' = 'none'
  private gazeX = 0
  private gazeY = 0
  private gazeTargetX = 0
  private gazeTargetY = 0
  private lipSync = 0
  private lipTarget = 0
  private physics: PhysicsTransform = { ...IDENTITY_PHYSICS }
  private expressionWeights: Record<string, number> = {}
  private lastHitRect = { x: 0, y: 0, w: 180, h: 200 }
  private loadSeq = 0

  async mount(container: HTMLElement): Promise<void> {
    if (this.mounted) return
    const THREE = await import('three')
    const { VRMUtils } = await import('@pixiv/three-vrm')
    void VRMUtils
    const rect = container.getBoundingClientRect()
    const width = Math.max(1, Math.round(rect.width || 180))
    const height = Math.max(1, Math.round(rect.height || 200))

    const renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(width, height, false)
    renderer.setClearColor(0x000000, 0)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.domElement.style.width = '100%'
    renderer.domElement.style.height = '100%'
    renderer.domElement.style.display = 'block'
    container.appendChild(renderer.domElement)
    this.canvas = renderer.domElement

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(28, width / height, 0.05, 40)
    camera.position.set(0, 1.15, 3.1)
    camera.lookAt(0, 1.05, 0)

    const hemi = new THREE.HemisphereLight(0xffffff, 0x9fb3c0, 2.1)
    scene.add(hemi)
    const key = new THREE.DirectionalLight(0xfff6ec, 2.2)
    key.position.set(1.4, 2.6, 2.4)
    scene.add(key)
    const rim = new THREE.DirectionalLight(0xbcd9e6, 1.1)
    rim.position.set(-1.8, 1.8, -1.6)
    scene.add(rim)

    const root = new THREE.Group()
    scene.add(root)

    const lookTarget = new THREE.Object3D()
    lookTarget.position.set(0, 1.45, 2.2)
    scene.add(lookTarget)

    this.rt = {
      THREE,
      vrm: null,
      renderer,
      scene,
      camera,
      root,
      headNode: null,
      baseHead: { x: 0, y: 0, z: 0 },
      lookTarget,
      baseScale: 1,
      baseY: 0,
    }
    this.mounted = true
    this.resize(width, height)
    this.observer = new ResizeObserver((entries) => {
      const e = entries[0]
      if (!e || !this.rt) return
      this.resize(Math.max(1, Math.round(e.contentRect.width)), Math.max(1, Math.round(e.contentRect.height)))
    })
    this.observer.observe(container)
    this.startLoop()
  }

  private resize(w: number, h: number): void {
    if (!this.rt) return
    this.rt.renderer.setSize(w, h, false)
    this.rt.camera.aspect = w / h
    this.rt.camera.updateProjectionMatrix()
  }

  async loadModel(path: string): Promise<void> {
    if (!this.rt) throw new Error('VRM 渲染器尚未挂载')
    const trimmed = path.trim()
    if (!trimmed) throw new Error('未配置 VRM 模型路径')
    const seq = ++this.loadSeq
    this.loading = true
    try {
      const buffer = await invoke<ArrayBuffer>('read_model_file', { path: trimmed })
      if (this.disposed || seq !== this.loadSeq) return
      const THREE = this.rt.THREE
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
      const { VRMLoaderPlugin, VRMUtils } = await import('@pixiv/three-vrm')
      const loader = new GLTFLoader()
      loader.register((parser: any) => new VRMLoaderPlugin(parser))
      const gltf = await loader.parseAsync(buffer, '')
      if (this.disposed || seq !== this.loadSeq) return
      const vrm = gltf.userData.vrm
      if (!vrm) throw new Error('文件中没有 VRM 数据')
      try {
        VRMUtils.removeUnnecessaryVertices(gltf.scene)
        VRMUtils.removeUnnecessaryJoints(gltf.scene)
        VRMUtils.rotateVRM0(vrm)
      } catch {
        // Optional optimizations; ignore on exotic models.
      }

      // Replace previous model.
      if (this.rt.vrm) {
        this.rt.root.remove(this.rt.vrm.scene)
        try {
          VRMUtils.deepDispose(this.rt.vrm.scene)
        } catch {
          // ignore
        }
      }

      // Fit the model into a consistent ~1.55 unit tall framing.
      const box = new THREE.Box3().setFromObject(gltf.scene)
      const size = box.getSize(new THREE.Vector3())
      const height = Math.max(0.01, size.y)
      const baseScale = 1.55 / height
      gltf.scene.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2)
      this.rt.root.add(gltf.scene)
      this.rt.baseScale = baseScale
      this.rt.root.scale.setScalar(baseScale)
      this.rt.vrm = vrm

      const humanoid = vrm.humanoid as any
      const head = humanoid?.getNormalizedBoneNode?.('head') ?? null
      this.rt.headNode = head
      if (head) {
        this.rt.baseHead = { x: head.rotation.x, y: head.rotation.y, z: head.rotation.z }
      }
      if (vrm.lookAt) {
        vrm.lookAt.autoUpdate = true
        vrm.lookAt.target = this.rt.lookTarget
      }
      this.expressionWeights = {}
      this.action = 'Idle'
      this.actionStart = performance.now()
      this.actionDuration = undefined
      this.lipSync = 0
      this.lipTarget = 0
    } finally {
      this.loading = false
    }
  }

  private startLoop(): void {
    if (this.raf || this.disposed) return
    this.lastTime = performance.now()
    const loop = (now: number) => {
      if (this.disposed) return
      if (this.paused) {
        this.raf = 0
        return
      }
      this.raf = requestAnimationFrame(loop)
      this.frame(now)
    }
    this.raf = requestAnimationFrame(loop)
  }

  private frame(now: number): void {
    const rt = this.rt
    if (!rt) return
    const dt = Math.min(0.08, Math.max(0.001, (now - this.lastTime) / 1000))
    this.lastTime = now

    const smooth = 1 - Math.exp(-dt / 0.09)
    this.gazeX += (this.gazeTargetX - this.gazeX) * smooth
    this.gazeY += (this.gazeTargetY - this.gazeY) * smooth
    this.lipSync += (this.lipTarget - this.lipSync) * (1 - Math.exp(-dt / 0.035))

    const p = this.physics
    const reduced = this.reducedMotion
    const t = (now - this.actionStart) / 1000
    const duration = this.actionDuration ? this.actionDuration / 1000 : Infinity

    // Procedural action accents.
    let hop = 0
    let shakeX = 0
    let turnY = 0
    let headTilt = 0
    switch (this.action) {
      case 'Surprise':
        if (t < 0.3) hop = 0.06 * Math.sin(Math.PI * (t / 0.3))
        break
      case 'Annoyed':
        if (t < 0.36) shakeX = 0.025 * Math.sin((2 * Math.PI * t) / 0.09) * (1 - t / 0.36)
        else if (t < 1.1) turnY = 0.7
        else if (t < 1.3) turnY = 0.7 * (1 - (t - 1.1) / 0.2)
        break
      case 'HeadPat':
        headTilt = reduced ? 0 : 0.08 * Math.sin(Math.min(1, t / 0.6) * Math.PI * 0.5)
        break
      case 'ReadBook':
      case 'TurnPage':
        headTilt = -0.16
        break
      case 'LookAway':
        if (t < Math.min(duration, 2.2)) turnY = 0.5
        break
      case 'Greet':
      case 'Wake':
      case 'Happy':
      case 'Done':
        headTilt = reduced ? 0 : 0.05 * Math.sin(Math.min(1, t / 0.5) * Math.PI)
        break
      default:
        break
    }

    // Root transform from physics + gaze.
    const scaleX = (p.flipX ? -1 : 1) * p.scaleX * (1 + this.gazeX * 0.01)
    const scaleY = p.scaleY * p.breathScale
    rt.root.scale.set(rt.baseScale * scaleX, rt.baseScale * scaleY, rt.baseScale)
    rt.root.position.set(p.offsetX * 0.01 + shakeX, hop + p.offsetY * 0.01, 0)
    rt.root.rotation.set(0, turnY, (-p.angle * Math.PI) / 180 + (reduced ? 0 : this.gazeX * 0.035))

    // Head + eyes look at the cursor.
    const look = rt.lookTarget
    look.position.set(this.gazeX * 1.3, 1.45 - this.gazeY * 0.75, 2.2)
    if (rt.headNode) {
      const yaw = this.gazeX * 0.38 + headTilt
      const pitch = this.gazeY * 0.22
      rt.headNode.rotation.set(
        rt.baseHead.x + pitch,
        rt.baseHead.y + yaw + (this.action === 'LookAway' ? 0.35 : 0),
        rt.baseHead.z,
      )
    }

    // Expressions + lip sync.
    if (rt.vrm) {
      const em = rt.vrm.expressionManager
      if (em) {
        const targetExpr: PetExpression =
          this.effect === 'blush'
            ? 'blush'
            : this.effect === 'focus'
              ? 'neutral'
              : ACTION_EXPRESSION[this.action] ?? this.expression
        const preset = EXPRESSION_PRESETS[targetExpr] ?? 'neutral'
        for (const name of ['happy', 'relaxed', 'surprised', 'angry', 'sorrow']) {
          const target = name === preset ? 0.85 : 0
          const cur = this.expressionWeights[name] ?? 0
          const next = cur + (target - cur) * (1 - Math.exp(-dt / 0.12))
          this.expressionWeights[name] = next
          em.setValue(name, next)
        }
        // Blink (procedural, subtle).
        if (!reduced) {
          const blinkPhase = (now % 4200) / 4200
          const blink = blinkPhase > 0.965 ? Math.sin(((blinkPhase - 0.965) / 0.035) * Math.PI) : 0
          em.setValue('blink', blink)
        } else {
          em.setValue('blink', 0)
        }
        const mouth = this.effect === 'focus' ? 0 : Math.max(0, Math.min(1, this.lipSync))
        em.setValue('aa', mouth)
      }
      rt.vrm.update(dt)
    }
    rt.renderer.render(rt.scene, rt.camera)

    // Cache projected bounds for hit testing.
    if (rt.vrm) {
      const box = new rt.THREE.Box3().setFromObject(rt.vrm.scene)
      const corners = [
        new rt.THREE.Vector3(box.min.x, box.min.y, box.min.z),
        new rt.THREE.Vector3(box.max.x, box.min.y, box.min.z),
        new rt.THREE.Vector3(box.min.x, box.max.y, box.min.z),
        new rt.THREE.Vector3(box.max.x, box.max.y, box.min.z),
      ]
      let minX = Infinity
      let maxX = -Infinity
      let minY = Infinity
      let maxY = -Infinity
      const w = rt.renderer.domElement.clientWidth || 180
      const h = rt.renderer.domElement.clientHeight || 200
      for (const c of corners) {
        c.applyMatrix4(rt.vrm.scene.matrixWorld).project(rt.camera)
        const sx = (c.x * 0.5 + 0.5) * w
        const sy = (-c.y * 0.5 + 0.5) * h
        minX = Math.min(minX, sx)
        maxX = Math.max(maxX, sx)
        minY = Math.min(minY, sy)
        maxY = Math.max(maxY, sy)
      }
      this.lastHitRect = { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) }
    }
  }

  setAction(action: PetAction, durationMs?: number): void {
    this.action = action
    this.actionStart = performance.now()
    this.actionDuration = durationMs
  }

  setExpression(expr: PetExpression): void {
    this.expression = expr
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
    if (paused) {
      if (this.raf) cancelAnimationFrame(this.raf)
      this.raf = 0
    } else {
      this.startLoop()
    }
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced
  }

  setEffect(name: 'blush' | 'focus' | 'none', strength = 1): void {
    this.effect = name
    void strength
  }

  getAspectRatio(): number {
    return 384 / 416
  }

  hitTest(localX: number, localY: number): 'none' | 'head' | 'body' {
    const r = this.lastHitRect
    if (localX < r.x || localX > r.x + r.w || localY < r.y || localY > r.y + r.h) return 'none'
    const ny = (localY - r.y) / r.h
    const nx = (localX - r.x) / r.w
    if (ny < 0.42 && nx > 0.12 && nx < 0.88) return 'head'
    if (nx > 0.18 && nx < 0.82) return 'body'
    return 'none'
  }

  getDebugState(): Record<string, unknown> {
    return {
      kind: this.kind,
      loaded: Boolean(this.rt?.vrm),
      paused: this.paused,
      loading: this.loading,
      action: this.action,
      gaze: [this.gazeX, this.gazeY],
      lipSync: this.lipSync,
    }
  }

  dispose(): void {
    this.disposed = true
    this.loadSeq++
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
    this.observer?.disconnect()
    this.observer = null
    if (this.rt) {
      try {
        if (this.rt.vrm) {
          this.rt.root.remove(this.rt.vrm.scene)
          this.rt.vrm = null
        }
      } catch {
        // ignore
      }
      try {
        this.rt.renderer.dispose()
      } catch {
        // ignore
      }
      this.rt = null
    }
    if (this.canvas?.parentElement) this.canvas.parentElement.removeChild(this.canvas)
    this.canvas = null
    this.mounted = false
  }
}
