#!/usr/bin/env node
// Yukino v2 offline asset pipeline.
//   * Reads ../Yukino/Assets/PetModel (read-only) and packs all 10 outfits into
//     per-form WebP texture atlases + manifest.json (frameCount/fps dynamic,
//     compatible with 8-frame sources and future 24fps interpolated sources).
//   * Builds src/data/voiceCatalog.json (56 recorded WAV + 30 form lines) with
//     Japanese text, hiragana ruby (kuromoji) and Chinese translation.
//   * Mirrors WAVs and prompt markdown into src-tauri/resources for bundling.
import sharp from 'sharp'
import { createRequire } from 'node:module'
import { mkdir, readFile, readdir, writeFile, rm, copyFile, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { recordedTranslations, formTranslations, formLabels } from './catalog-i18n.mjs'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = path.resolve(root, '..')
const petModelDir = path.join(repoRoot, 'Yukino', 'Assets', 'PetModel')
const voiceSrcDir = path.join(repoRoot, 'Yukino', 'Assets', 'Voice')
const promptsSrcDir = path.join(repoRoot, 'Yukino', 'Resources', 'Prompts')
const outPetDir = path.join(root, 'src', 'assets', 'pet')
const outDataDir = path.join(root, 'src', 'data')
const tauriResDir = path.join(root, 'src-tauri', 'resources')
const FORM_ORDER = [
  'default', 'summer_uniform', 'winter_shirt', 'sweater_vest', 'twintail_dress',
  'apron', 'burgundy_knit', 'orange_tshirt', 'tuxedo', 'beret_date',
]
const ATLAS_QUALITY = Number(process.env.ATLAS_QUALITY || 84)
const THUMB_WIDTH = 192
const THUMB_HEIGHT = 208

const warnings = []
function warn(message) {
  warnings.push(message)
  console.warn('  ! ' + message)
}

// ---------------------------------------------------------------------------
// Japanese ruby
// ---------------------------------------------------------------------------
let tokenizer = null
function loadTokenizer() {
  try {
    const kuromoji = require('kuromoji')
    const dicPath = path.join(root, 'node_modules', 'kuromoji', 'dict')
    return new Promise((resolve) => {
      kuromoji.builder({ dicPath }).build((err, built) => {
        if (err) {
          console.warn('  ! kuromoji tokenizer unavailable:', err.message)
          resolve(null)
        } else resolve(built)
      })
    })
  } catch (err) {
    console.warn('  ! kuromoji not installed, ruby will be empty:', err.message)
    return Promise.resolve(null)
  }
}
const KANJI_RE = /[\u3400-\u4dbf\u4e00-\u9fff々]/
function katakanaToHiragana(text) {
  return text.replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
}
function buildRuby(jp) {
  if (!tokenizer) return [{ base: jp, reading: '' }]
  const tokens = tokenizer.tokenize(jp)
  if (!tokens || !tokens.length || tokens.map((t) => t.surface_form).join('') !== jp) {
    return [{ base: jp, reading: '' }]
  }
  const segments = []
  for (const token of tokens) {
    const base = token.surface_form
    let reading = ''
    if (token.reading && token.reading !== '*' && KANJI_RE.test(base)) {
      const hira = katakanaToHiragana(token.reading)
      if (hira && hira !== base) reading = hira
    }
    if (!reading && segments.length && !segments[segments.length - 1].reading) {
      segments[segments.length - 1].base += base
    } else {
      segments.push({ base, reading })
    }
  }
  return segments
}

// ---------------------------------------------------------------------------
// WAV duration (RIFF chunks, tolerant of LIST/JUNK like the legacy reader)
// ---------------------------------------------------------------------------
async function wavDurationMs(file) {
  try {
    const buf = await readFile(file)
    if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return 0
    const end = Math.min(buf.length, 8 + buf.readUInt32LE(4))
    let pos = 12
    let bytesPerSecond = 0
    let blockAlign = 0
    let dataBytes = 0
    while (pos + 8 <= end) {
      const id = buf.toString('ascii', pos, pos + 4)
      const size = buf.readUInt32LE(pos + 4)
      const next = pos + 8 + size
      if (next > end) break
      if (id === 'fmt ' && size >= 16) {
        const format = buf.readUInt16LE(pos + 8)
        const channels = buf.readUInt16LE(pos + 10)
        const sampleRate = buf.readUInt32LE(pos + 12)
        bytesPerSecond = buf.readUInt32LE(pos + 16)
        blockAlign = buf.readUInt16LE(pos + 20)
        const bits = buf.readUInt16LE(pos + 22)
        if (![1, 3].includes(format) || !channels || !sampleRate || !bits || blockAlign !== channels * Math.ceil(bits / 8)) {
          return 0
        }
      } else if (id === 'data') {
        dataBytes += size
      }
      pos = next + (size & 1)
    }
    if (!bytesPerSecond || !blockAlign || !dataBytes || dataBytes % blockAlign !== 0) return 0
    return Math.ceil((dataBytes * 1000) / bytesPerSecond)
  } catch {
    return 0
  }
}

// ---------------------------------------------------------------------------
// Voice catalog
// ---------------------------------------------------------------------------
function unescapeCSharp(s) {
  return s.replace(/\\"/g, '"').replace(/\\\\/g, '\\')
}
function extractStrings(body) {
  const out = []
  const re = /"((?:[^"\\]|\\.)*)"/g
  let m
  while ((m = re.exec(body))) out.push(unescapeCSharp(m[1]))
  return out
}

async function buildVoiceCatalog() {
  const sourcePath = path.join(repoRoot, 'Yukino', 'Presentation', 'Pet', 'PetVoiceCatalog.cs')
  const source = await readFile(sourcePath, 'utf8')
  const wavFiles = (await readdir(voiceSrcDir)).filter((f) => f.toLowerCase().endsWith('.wav'))
  const wavSet = new Set(wavFiles)
  const lines = []
  const seenFiles = new Set()

  // Add(PetAction.X, ("file", "text"), ...);
  for (const m of source.matchAll(/Add\(PetAction\.(\w+),\s*([\s\S]*?)\);/g)) {
    const action = m[1]
    const strings = extractStrings(m[2])
    for (let i = 0; i + 1 < strings.length; i += 2) {
      const stem = strings[i]
      const jp = strings[i + 1]
      const file = stem.endsWith('.wav') ? stem : `${stem}.wav`
      if (seenFiles.has(file)) continue
      seenFiles.add(file)
      lines.push({
        id: stem.replace(/\.wav$/, ''),
        file,
        action,
        jp,
        ruby: buildRuby(jp),
        cn: recordedTranslations[stem] ?? '',
        formId: null,
      })
    }
  }
  // Greetings assigned through Load("stem", "text").
  for (const m of source.matchAll(/_greetings\[\d\]\s*=\s*Load\("([^"]+)",\s*"((?:[^"\\]|\\.)*)"\)/g)) {
    const stem = m[1]
    const jp = unescapeCSharp(m[2])
    const file = `${stem}.wav`
    if (seenFiles.has(file)) continue
    seenFiles.add(file)
    lines.push({
      id: stem,
      file,
      action: 'Startup',
      jp,
      ruby: buildRuby(jp),
      cn: recordedTranslations[stem] ?? '',
      formId: null,
    })
  }
  // Any WAV present on disk but not described by the legacy catalog.
  for (const file of wavFiles.sort()) {
    if (seenFiles.has(file)) continue
    const stem = file.replace(/\.wav$/i, '')
    warn(`WAV ${file} is not mapped in PetVoiceCatalog.cs; adding with empty subtitle`)
    seenFiles.add(file)
    lines.push({ id: stem, file, action: 'Unknown', jp: '', ruby: [], cn: '', formId: null })
  }
  for (const line of lines) {
    if (!wavSet.has(line.file)) warn(`catalog line ${line.file} has no WAV on disk`)
    if (!line.cn) warn(`missing Chinese translation for recorded line ${line.id}`)
    if (!line.jp) warn(`missing Japanese text for recorded line ${line.id}`)
    line.durationMs = await wavDurationMs(path.join(voiceSrcDir, line.file))
  }

  // AddFormLines("form", "jp", ...);
  const formLineMap = new Map()
  for (const m of source.matchAll(/AddFormLines\("([\w-]+)",\s*([\s\S]*?)\);/g)) {
    const formId = m[1]
    const texts = extractStrings(m[2])
    formLineMap.set(
      formId,
      texts.map((jp, index) => ({
        file: `form_v2_${formId}_${index}.wav`,
        index,
        action: 'FormLine',
        formId,
        jp,
        ruby: buildRuby(jp),
        cn: formTranslations[`${formId}_${index}`] ?? '',
        durationMs: Math.min(4600, Math.max(3000, 2600 + jp.length * 75)),
      })),
    )
  }
  const formIds = [...new Set([...FORM_ORDER, ...formLineMap.keys()])]
  const forms = formIds
    .filter((id) => formLineMap.has(id) || formLabels[id])
    .map((id) => {
      const meta = formLabels[id] ?? { label: id, description: '', accent: '#295b6b', snow: false }
      const formLines = (formLineMap.get(id) ?? []).map((line) => {
        if (!line.cn) warn(`missing Chinese translation for form line ${id}_${line.index}`)
        return line
      })
      return { id, label: meta.label, description: meta.description, accent: meta.accent, snow: meta.snow, lines: formLines }
    })
  for (const form of forms) {
    if (form.lines.length !== 3) warn(`form ${form.id} has ${form.lines.length} lines (expected 3)`)
  }
  const formLineCount = forms.reduce((sum, f) => sum + f.lines.length, 0)

  const catalog = {
    version: 2,
    counts: { recorded: lines.length, formLines: formLineCount, forms: forms.length },
    forms,
    lines,
  }
  await mkdir(outDataDir, { recursive: true })
  await writeFile(path.join(outDataDir, 'voiceCatalog.json'), JSON.stringify(catalog, null, 2) + '\n', 'utf8')

  // Mirror assets used by the native runtime.
  const voiceOut = path.join(tauriResDir, 'voice')
  await mkdir(voiceOut, { recursive: true })
  for (const file of wavFiles) await copyFile(path.join(voiceSrcDir, file), path.join(voiceOut, file))
  const promptOut = path.join(tauriResDir, 'prompts')
  await rm(promptOut, { recursive: true, force: true })
  await mkdir(path.join(promptOut, 'relationship_tone'), { recursive: true })
  for (const name of await readdir(promptsSrcDir)) {
    if (name.endsWith('.md')) await copyFile(path.join(promptsSrcDir, name), path.join(promptOut, name))
  }
  const toneDir = path.join(promptsSrcDir, 'relationship_tone')
  for (const name of await readdir(toneDir)) {
    if (name.endsWith('.md')) await copyFile(path.join(toneDir, name), path.join(promptOut, 'relationship_tone', name))
  }
  return { catalog, wavFiles }
}

// ---------------------------------------------------------------------------
// Pet texture atlases
// ---------------------------------------------------------------------------
function formDir(formId) {
  return formId === 'default' ? petModelDir : path.join(petModelDir, 'Forms', formId)
}

async function discoverForm(formId, baseFps) {
  const dir = formDir(formId)
  const files = await readdir(dir)
  const groups = new Map()
  for (const file of files) {
    const m = /^frame-([a-z][a-z0-9_]*)-(\d+)\.png$/i.exec(file)
    if (!m) continue
    const anim = m[1].toLowerCase()
    const index = Number(m[2])
    if (!groups.has(anim)) groups.set(anim, new Map())
    groups.get(anim).set(index, file)
  }
  if (!groups.has('idle')) throw new Error(`${formId}: missing idle animation`)
  const animations = []
  for (const [anim, map] of groups) {
    const indices = [...map.keys()].sort((a, b) => a - b)
    const frameCount = indices[indices.length - 1] + 1
    const frames = []
    for (let i = 0; i < frameCount; i++) {
      const file = map.get(i)
      if (!file) throw new Error(`${formId}/${anim}: missing frame ${i}`)
      frames.push(path.join(dir, file))
    }
    animations.push({
      name: anim,
      frameCount,
      fps: frameCount > 8 ? 24 : baseFps,
      frames,
    })
  }
  // Stable animation order: idle first, then pet.json order, then any extra.
  const order = ['idle', 'thinking', 'reading', 'resting', 'greet', 'headpat', 'happy', 'walk']
  animations.sort((a, b) => {
    const ia = order.indexOf(a.name)
    const ib = order.indexOf(b.name)
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.name.localeCompare(b.name)
  })
  return animations
}

async function buildAtlas(formId, meta, petJson) {
  const { frameWidth: W, frameHeight: H } = petJson
  const baseFps = 1000 / (petJson.frameIntervalMs || 165)
  const animations = await discoverForm(formId, baseFps)
  const totalFrames = animations.reduce((sum, a) => sum + a.frameCount, 0)
  const maxCount = Math.max(...animations.map((a) => a.frameCount))
  const cols = maxCount <= 8 ? Math.max(maxCount, 8) : 12
  const rows = Math.ceil(totalFrames / cols)
  const atlasW = cols * W
  const atlasH = rows * H
  if (atlasW > 8192 || atlasH > 8192) throw new Error(`${formId}: atlas ${atlasW}x${atlasH} exceeds 8192px limit`)

  const composites = []
  const spriteFrames = {}
  const manifestAnims = {}
  let tile = 0
  for (const anim of animations) {
    const frameNames = []
    const frameRects = []
    for (let i = 0; i < anim.frameCount; i++) {
      const rect = { x: (tile % cols) * W, y: Math.floor(tile / cols) * H, w: W, h: H }
      composites.push({ input: anim.frames[i], left: rect.x, top: rect.y })
      const key = `${anim.name}_${i}`
      frameNames.push(key)
      frameRects.push(rect)
      spriteFrames[key] = {
        frame: { ...rect },
        rotated: false,
        trimmed: false,
        spriteSourceSize: { x: 0, y: 0, w: W, h: H },
        sourceSize: { w: W, h: H },
      }
      tile++
    }
    manifestAnims[anim.name] = {
      frameCount: anim.frameCount,
      fps: anim.fps,
      frames: frameRects,
      frameNames,
    }
  }

  const formsOut = path.join(outPetDir, 'forms')
  const thumbsOut = path.join(outPetDir, 'thumbs')
  await mkdir(formsOut, { recursive: true })
  await mkdir(thumbsOut, { recursive: true })

  const webpPath = path.join(formsOut, `${formId}.webp`)
  const pipeline = sharp({
    create: { width: atlasW, height: atlasH, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  }).composite(composites)
  await pipeline.webp({ quality: ATLAS_QUALITY, alphaQuality: 92, effort: 5, smartSubsample: true }).toFile(webpPath)

  // Fast-swap idle atlas: only the idle animation (typically 8 frames, ~1/8
  // of the pixels). The renderer swaps this in first (<50ms) and streams the
  // full animation atlas in the background.
  const idleAnim = animations.find((a) => a.name === 'idle')
  const idleCols = idleAnim.frameCount <= 8 ? Math.max(idleAnim.frameCount, 1) : 12
  const idleRows = Math.ceil(idleAnim.frameCount / idleCols)
  const idleW = idleCols * W
  const idleH = idleRows * H
  const idleRects = idleAnim.frames.map((_, i) => ({
    x: (i % idleCols) * W,
    y: Math.floor(i / idleCols) * H,
    w: W,
    h: H,
  }))
  const idleComposites = idleAnim.frames.map((input, i) => ({ input, left: idleRects[i].x, top: idleRects[i].y }))
  const idleWebpPath = path.join(formsOut, `${formId}-idle.webp`)
  await sharp({
    create: { width: idleW, height: idleH, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite(idleComposites)
    .webp({ quality: ATLAS_QUALITY, alphaQuality: 92, effort: 5, smartSubsample: true })
    .toFile(idleWebpPath)
  const idleStat = await stat(idleWebpPath)

  const sheetJson = {
    frames: spriteFrames,
    animations: Object.fromEntries(animations.map((a) => [a.name, Array.from({ length: a.frameCount }, (_, i) => `${a.name}_${i}`)])),
    meta: {
      app: 'yukino-v2 optimize-assets',
      version: '2.0',
      image: `${formId}.webp`,
      format: 'RGBA8888',
      size: { w: atlasW, h: atlasH },
      scale: '1',
    },
  }
  await writeFile(path.join(formsOut, `${formId}.json`), JSON.stringify(sheetJson), 'utf8')

  const idle0 = animations.find((a) => a.name === 'idle').frames[0]
  await sharp(idle0)
    .resize(THUMB_WIDTH, THUMB_HEIGHT, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp({ quality: 86, alphaQuality: 92, effort: 5 })
    .toFile(path.join(thumbsOut, `${formId}.webp`))

  const st = await stat(webpPath)
  return {
    id: formId,
    label: meta.label,
    description: meta.description,
    accent: meta.accent,
    snow: meta.snow,
    atlas: `forms/${formId}.webp`,
    atlasJson: `forms/${formId}.json`,
    idle: {
      atlas: `forms/${formId}-idle.webp`,
      size: { w: idleW, h: idleH },
      frameCount: idleAnim.frameCount,
      fps: idleAnim.fps,
      frames: idleRects,
      bytes: idleStat.size,
    },
    thumb: `thumbs/${formId}.webp`,
    frameWidth: W,
    frameHeight: H,
    frameCounts: Object.fromEntries(animations.map((a) => [a.name, a.frameCount])),
    totalFrames,
    atlasSize: { w: atlasW, h: atlasH },
    animations: manifestAnims,
    bytes: st.size + idleStat.size,
  }
}

async function main() {
  console.log('== Yukino v2 asset pipeline ==')
  tokenizer = await loadTokenizer()
  console.log(tokenizer ? '  ruby: kuromoji tokenizer ready' : '  ruby: tokenizer unavailable (empty ruby)')

  // Voice catalog + native resource mirror
  const { catalog, wavFiles } = await buildVoiceCatalog()
  console.log(`  voiceCatalog.json: ${catalog.counts.recorded} recorded + ${catalog.counts.formLines} form lines across ${catalog.counts.forms} forms`)

  // Pet atlases
  const petJson = JSON.parse(await readFile(path.join(petModelDir, 'pet.json'), 'utf8'))
  await rm(path.join(outPetDir, 'forms'), { recursive: true, force: true })
  await rm(path.join(outPetDir, 'thumbs'), { recursive: true, force: true })
  const availableForms = FORM_ORDER.filter((id) => existsSync(path.join(formDir(id), 'frame-idle-00.png')))
  const manifestForms = []
  let totalBytes = 0
  let totalFrames = 0
  for (const formId of availableForms) {
    const meta = formLabels[formId] ?? { label: formId, description: '', accent: '#295b6b', snow: false }
    const built = await buildAtlas(formId, meta, petJson)
    manifestForms.push(built)
    totalBytes += built.bytes
    totalFrames += built.totalFrames
    console.log(
      `  atlas ${formId.padEnd(16)} ${String(built.atlasSize.w).padStart(4)}x${String(built.atlasSize.h).padStart(4)}  ` +
        `${built.totalFrames} frames  ${(built.bytes / 1024 / 1024).toFixed(2)} MB  ` +
        `[${Object.entries(built.frameCounts).map(([k, v]) => `${k}:${v}`).join(' ')}]`,
    )
  }
  const manifest = {
    schemaVersion: 2,
    pet: {
      id: petJson.id,
      displayName: petJson.displayName,
      frameWidth: petJson.frameWidth,
      frameHeight: petJson.frameHeight,
      aspectRatio: Number((petJson.frameWidth / petJson.frameHeight).toFixed(6)),
    },
    formOrder: manifestForms.map((f) => f.id),
    forms: manifestForms,
    totals: {
      forms: manifestForms.length,
      frames: totalFrames,
      atlasBytes: totalBytes,
      atlasMB: Number((totalBytes / 1024 / 1024).toFixed(2)),
    },
  }
  await mkdir(outPetDir, { recursive: true })
  await writeFile(path.join(outPetDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8')

  console.log('-- summary --')
  console.log(`  forms: ${manifestForms.length}/10, frames: ${totalFrames}/640`)
  console.log(`  WebP atlases: ${manifest.totals.atlasMB} MB (source PNG 74.36 MB, saved ${(100 - (totalBytes / (74.36 * 1024 * 1024)) * 100).toFixed(1)}%)`)
  console.log(`  WAV mirrored: ${wavFiles.length}, prompts mirrored: ${existsSync(path.join(tauriResDir, 'prompts', 'character_profile.md'))}`)
  if (manifestForms.length !== 10) throw new Error(`expected 10 forms, got ${manifestForms.length}`)
  if (totalFrames !== 640) throw new Error(`expected 640 frames, got ${totalFrames}`)
  if (catalog.counts.recorded !== 56) throw new Error(`expected 56 recorded lines, got ${catalog.counts.recorded}`)
  if (catalog.counts.formLines !== 30) throw new Error(`expected 30 form lines, got ${catalog.counts.formLines}`)
  if (warnings.length) console.log(`  warnings: ${warnings.length}`)
}

main().catch((err) => {
  console.error('optimize-assets failed:', err)
  process.exitCode = 1
})
