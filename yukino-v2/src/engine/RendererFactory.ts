import type { AppSettings, PetFormId } from '../lib/types'
import type { IPetRenderer } from './IPetRenderer'
import { PixiSpriteRenderer } from './PixiSpriteRenderer'

export type RendererKind = 'sprite' | 'live2d' | 'vrm'

export function rendererKindFromSettings(settings: AppSettings): RendererKind {
  const mode = settings.RendererMode
  if (mode === 'live2d' || mode === 'vrm') return mode
  return 'sprite'
}

/** The identifier passed to `IPetRenderer.loadModel`. Sprites use the outfit
 * id; Live2D/VRM use their configured local model path. */
export function modelIdFor(kind: RendererKind, settings: AppSettings, formId: PetFormId | string): string {
  if (kind === 'vrm') return settings.VrmModelPath || ''
  if (kind === 'live2d') return settings.Live2DModelPath || ''
  return formId
}

export async function createPetRenderer(kind: RendererKind): Promise<IPetRenderer> {
  if (kind === 'vrm') {
    const { VrmPetRenderer } = await import('./VrmPetRenderer')
    return new VrmPetRenderer()
  }
  if (kind === 'live2d') {
    const { Live2DPetRenderer } = await import('./Live2DPetRenderer')
    return new Live2DPetRenderer()
  }
  return new PixiSpriteRenderer()
}
