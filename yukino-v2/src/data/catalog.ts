import manifestJson from '../assets/pet/manifest.json'
import catalogJson from './voiceCatalog.json'
import type {
  FormManifest,
  PetAction,
  PetFormId,
  PetManifest,
  VoiceCatalog,
  VoiceForm,
  VoiceLine,
} from '../lib/types'

export const petManifest = manifestJson as unknown as PetManifest
export const voiceCatalog = catalogJson as unknown as VoiceCatalog

const atlasModules = import.meta.glob('../assets/pet/forms/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>

const idleAtlasModules = import.meta.glob('../assets/pet/forms/*-idle.webp', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>

const thumbModules = import.meta.glob('../assets/pet/thumbs/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>

export const forms: FormManifest[] = petManifest.forms

export function getForm(formId: string): FormManifest | undefined {
  return forms.find((f) => f.id === formId)
}

export function getFormVoice(formId: string): VoiceForm | undefined {
  return voiceCatalog.forms.find((f) => f.id === formId)
}

export function atlasUrl(formId: string): string {
  const hit = Object.entries(atlasModules).find(([key]) => key.endsWith(`/${formId}.webp`))
  if (!hit) throw new Error(`Atlas for form ${formId} is missing from the build`)
  return hit[1]
}

export function idleAtlasUrl(formId: string): string {
  const hit = Object.entries(idleAtlasModules).find(([key]) => key.endsWith(`/${formId}-idle.webp`))
  if (!hit) throw new Error(`Idle atlas for form ${formId} is missing from the build`)
  return hit[1]
}

export function thumbUrl(formId: string): string {
  const hit = Object.entries(thumbModules).find(([key]) => key.endsWith(`/${formId}.webp`))
  return hit ? hit[1] : ''
}

export function allForms(): FormManifest[] {
  return forms
}

export function allLines(): VoiceLine[] {
  return voiceCatalog.lines
}

/** Map action -> voice pool action (drag/walk share a pool). */
export function voicePoolForAction(action: PetAction): string | null {
  switch (action) {
    case 'DragLeft':
      return 'DragRight'
    case 'WalkLeft':
      return 'WalkRight'
    default:
      return action
  }
}

export function linesForAction(action: string): VoiceLine[] {
  return voiceCatalog.lines.filter((l) => l.action === action)
}

/** Shuffle-bag picker that avoids immediately repeating the previous line. */
export class VoicePicker {
  private bags = new Map<string, VoiceLine[]>()
  private last = new Map<string, string>()
  private random: () => number

  constructor(random: () => number = Math.random) {
    this.random = random
  }

  private refill(key: string, pool: VoiceLine[]): VoiceLine[] {
    const order = [...pool]
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1))
      ;[order[i], order[j]] = [order[j], order[i]]
    }
    if (order.length > 1 && this.last.get(key) === order[0].id) {
      const swap = 1 + Math.floor(this.random() * (order.length - 1))
      ;[order[0], order[swap]] = [order[swap], order[0]]
    }
    this.bags.set(key, order)
    return order
  }

  private nextFrom(key: string, pool: VoiceLine[]): VoiceLine | null {
    if (!pool.length) return null
    let bag = this.bags.get(key)
    if (!bag || bag.length === 0) bag = this.refill(key, pool)
    const line = bag.shift()!
    this.last.set(key, line.id ?? line.file)
    return line
  }

  pickAction(action: PetAction): VoiceLine | null {
    const poolAction = voicePoolForAction(action)
    if (!poolAction) return null
    return this.nextFrom(`action:${poolAction}`, linesForAction(poolAction))
  }

  pickForm(formId: string): VoiceLine | null {
    const form = getFormVoice(formId)
    if (!form || !form.lines.length) return null
    return this.nextFrom(`form:${formId}`, form.lines)
  }

  /** Mirrors the legacy catalog: 45% chance of a form-specific line for social actions. */
  pick(action: PetAction, formId: string): VoiceLine | null {
    const social: PetAction[] = ['Greet', 'Happy', 'HeadPat', 'WalkLeft', 'WalkRight', 'Mutter']
    if (social.includes(action) && this.random() < 0.45) {
      const formLine = this.pickForm(formId)
      if (formLine) return formLine
    }
    return this.pickAction(action)
  }

  pickGreeting(hour: number): VoiceLine | null {
    const stem = hour >= 5 && hour < 11 ? 'start_morning' : hour >= 11 && hour < 18 ? 'start_noon' : 'start_night'
    return voiceCatalog.lines.find((l) => l.id === stem) ?? this.pickAction('Greet')
  }
}

/** Port of legacy ResolveScheduledForm; `weekday` 0=Sunday..6=Saturday. */
export function resolveScheduledForm(
  month: number,
  weekday: number,
  isAvailable: (id: string) => boolean = (id) => Boolean(getForm(id)),
): PetFormId {
  let pick: PetFormId = 'default'
  if (weekday === 6) pick = 'beret_date'
  else if (weekday === 0) pick = 'twintail_dress'
  else if (month >= 5 && month <= 9) pick = 'summer_uniform'
  if (pick === 'default') return 'default'
  return isAvailable(pick) ? pick : 'default'
}

export function resolveScheduledFormForDate(date: Date): PetFormId {
  return resolveScheduledForm(date.getMonth() + 1, date.getDay())
}

export function ensureValidFormId(value: unknown): PetFormId {
  return typeof value === 'string' && forms.some((f) => f.id === value) ? (value as PetFormId) : 'default'
}

export function formLabel(formId: string): string {
  return getForm(formId)?.label ?? formId
}
