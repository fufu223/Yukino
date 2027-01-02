// Copies the kuromoji browser build and its dictionary into public/ so the
// overlay/panel can load it with a plain <script> tag (no bundler fs shims).
import { cp, mkdir, access, copyFile, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const srcPkg = path.join(root, 'node_modules', 'kuromoji')
const outDir = path.join(root, 'public', 'kuromoji')

async function main() {
  if (!existsSync(srcPkg)) {
    console.warn('[copy-kuromoji] kuromoji not installed yet; skipping')
    return
  }
  await mkdir(path.join(outDir, 'dict'), { recursive: true })

  const browserBuild = [
    path.join(srcPkg, 'build', 'kuromoji.js'),
    path.join(srcPkg, 'dist', 'kuromoji.js'),
  ].find((p) => existsSync(p))
  if (!browserBuild) {
    console.warn('[copy-kuromoji] kuromoji browser build not found')
    return
  }
  await copyFile(browserBuild, path.join(outDir, 'kuromoji.js'))

  const dictCandidates = [path.join(srcPkg, 'dict'), path.join(srcPkg, 'dicts')]
  const dictSrc = dictCandidates.find((p) => existsSync(p))
  if (!dictSrc) {
    console.warn('[copy-kuromoji] kuromoji dictionary not found')
    return
  }
  let count = 0
  for (const name of await readdir(dictSrc)) {
    if (!name.endsWith('.dat.gz') && !name.endsWith('.dat')) continue
    await copyFile(path.join(dictSrc, name), path.join(outDir, 'dict', name))
    count++
  }
  await access(path.join(outDir, 'kuromoji.js'))
  console.log(`[copy-kuromoji] ready: kuromoji.js + ${count} dictionary files -> public/kuromoji`)
}

main().catch((err) => {
  console.error('[copy-kuromoji] failed:', err)
  process.exitCode = 1
})
