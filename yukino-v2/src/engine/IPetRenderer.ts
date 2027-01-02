import type { PetAction, PetExpression } from '../lib/types'

/** Transform applied on top of the animation pose (pivot at the feet). */
export interface PhysicsTransform {
  /** Drag tilt in degrees, clamped to -14..+14. */
  angle: number
  /** Landing squash/stretch on Y (1.0 at rest). */
  scaleY: number
  /** Landing squash/stretch on X (1.0 at rest). */
  scaleX: number
  /** Breathing scale (1.000..1.012), combined with landing scale by renderer. */
  breathScale: number
  /** Horizontal offset in logical pixels (edge peek / drag inertia). */
  offsetX: number
  /** Vertical offset in logical pixels (surprise hop / drag sway). */
  offsetY: number
  /** Mirror horizontally (walk/drag direction). */
  flipX: boolean
}

export const IDENTITY_PHYSICS: PhysicsTransform = {
  angle: 0,
  scaleY: 1,
  scaleX: 1,
  breathScale: 1,
  offsetX: 0,
  offsetY: 0,
  flipX: false,
}

/**
 * Pluggable pet renderer contract. Implementations: PixiSpriteRenderer (P1),
 * VrmPetRenderer (P3), Live2DPetRenderer (P3). The UI only talks to this.
 */
export interface IPetRenderer {
  readonly kind: 'sprite' | 'live2d' | 'vrm'
  mount(container: HTMLElement): Promise<void>
  loadModel(modelId: string): Promise<void>
  setAction(action: PetAction, durationMs?: number): void
  setExpression(expr: PetExpression): void
  /** Global gaze normalized to -1.0..1.0 (x: right positive, y: down positive). */
  setGaze(normX: number, normY: number): void
  /** Audio RMS envelope 0.0..1.0. */
  setLipSync(rms: number): void
  setPhysics(state: PhysicsTransform): void
  hitTest(localX: number, localY: number): 'none' | 'head' | 'body'
  /** Pause rendering (fullscreen / hidden / lock screen) to save power. */
  setPaused(paused: boolean): void
  dispose(): void
}

/** Optional capability implemented by renderers that support extra effects. */
export interface IPetRendererExtras {
  setEffect(name: 'blush' | 'focus' | 'none', strength?: number): void
  setReducedMotion(reduced: boolean): void
  /** Current model's natural aspect ratio (width / height). */
  getAspectRatio(): number
  getDebugState?(): Record<string, unknown>
}
