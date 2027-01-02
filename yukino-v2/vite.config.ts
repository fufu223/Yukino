import { defineConfig, type Plugin } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const host = process.env.TAURI_DEV_HOST
const projectRoot = path.dirname(fileURLToPath(import.meta.url))
const kuromojiDictDir = path.join(projectRoot, 'public', 'kuromoji', 'dict')

/**
 * kuromoji's dictionary files are `.dat.gz` but the library gunzips them itself
 * via pako. Vite's static server would otherwise add `Content-Encoding: gzip`,
 * causing the browser to decompress them twice ("invalid file signature").
 * Serve those files raw with an identity encoding in dev and preview.
 */
function kuromojiRawPlugin(): Plugin {
  const middleware = (req: any, res: any, next: () => void) => {
    const url: string = req.url || ''
    if (!url.startsWith('/kuromoji/dict/')) {
      next()
      return
    }
    const rel = decodeURIComponent(url.split('?')[0].slice('/kuromoji/dict/'.length))
    const file = path.resolve(kuromojiDictDir, rel)
    if (!file.startsWith(path.resolve(kuromojiDictDir)) || !existsSync(file)) {
      res.statusCode = 404
      res.end('not found')
      return
    }
    res.setHeader('Content-Type', 'application/octet-stream')
    res.setHeader('Content-Encoding', 'identity')
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    res.end(readFileSync(file))
  }
  return {
    name: 'yukino-kuromoji-raw',
    configureServer(server) {
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), kuromojiRawPlugin()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  build: {
    // WebView2 on Windows is evergreen Chromium; target modern engines.
    target: 'chrome110',
    minify: 'esbuild',
    sourcemap: false,
    chunkSizeWarningLimit: 3000,
    rollupOptions: {
      output: {
        manualChunks: {
          pixi: ['pixi8'],
          three: ['three', '@pixiv/three-vrm'],
          motion: ['motion', 'motion/react'],
        },
      },
    },
  },
  optimizeDeps: {
    include: ['pixi8', 'pixi.js', 'pixi-live2d-display/cubism4', 'motion/react', 'lucide-react'],
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
