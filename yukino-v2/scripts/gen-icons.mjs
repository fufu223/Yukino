// Generates the application/tray icons from the bundled default Yukino idle
// frame (read-only source). Runs during postinstall so `tauri build` always has
// a valid icon set even on a fresh checkout.
import sharp from 'sharp'
import { mkdir, writeFile, access } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = path.resolve(root, '..', 'Yukino', 'Assets', 'PetModel', 'frame-idle-00.png')
const outDir = path.join(root, 'src-tauri', 'icons')

async function main() {
  if (!existsSync(source)) {
    console.warn('[gen-icons] source frame not found; keeping existing icons')
    return
  }
  await mkdir(outDir, { recursive: true })
  // Face / upper-body crop keeps the icon legible at 16-32px.
  const crop = { left: 74, top: 10, width: 236, height: 236 }
  const base = sharp(source).extract(crop).resize(512, 512, { fit: 'cover' })

  const png512 = await base.clone().png().toBuffer()
  await writeFile(path.join(outDir, 'icon.png'), png512)
  await writeFile(path.join(outDir, '128x128@2x.png'), await base.clone().resize(256, 256).png().toBuffer())
  await writeFile(path.join(outDir, '128x128.png'), await base.clone().resize(128, 128).png().toBuffer())
  await writeFile(path.join(outDir, '32x32.png'), await base.clone().resize(32, 32).png().toBuffer())
  await writeFile(path.join(outDir, 'tray.png'), await base.clone().resize(32, 32).png().toBuffer())

  // ICO container embedding PNG frames (valid since Vista).
  const sizes = [16, 24, 32, 48, 64, 128, 256]
  const frames = await Promise.all(
    sizes.map(async (s) => ({ size: s, data: await base.clone().resize(s, s).png().toBuffer() })),
  )
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(frames.length, 4)
  const entries = Buffer.alloc(16 * frames.length)
  let offset = 6 + entries.length
  frames.forEach((f, i) => {
    const e = 16 * i
    entries.writeUInt8(f.size >= 256 ? 0 : f.size, e)
    entries.writeUInt8(f.size >= 256 ? 0 : f.size, e + 1)
    entries.writeUInt8(0, e + 2)
    entries.writeUInt8(0, e + 3)
    entries.writeUInt16LE(1, e + 4)
    entries.writeUInt16LE(32, e + 6)
    entries.writeUInt32LE(f.data.length, e + 8)
    entries.writeUInt32LE(offset, e + 12)
    offset += f.data.length
  })
  await writeFile(path.join(outDir, 'icon.ico'), Buffer.concat([header, entries, ...frames.map((f) => f.data)]))
  await access(path.join(outDir, 'icon.ico'))
  console.log(`[gen-icons] wrote icon.ico + png set (${frames.length} sizes) -> src-tauri/icons`)
}

main().catch((err) => {
  console.error('[gen-icons] failed:', err)
  process.exitCode = 1
})
