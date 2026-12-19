import {
  createReadStream,
  existsSync,
  mkdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import type { ServerResponse } from 'node:http'
import { dirname, extname, join } from 'node:path'
import react from '@vitejs/plugin-react'
import type { Connect, Plugin } from 'vite'
import { defineConfig } from 'vite'

// COOP/COEP enable SharedArrayBuffer for onnxruntime threaded WASM.
const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

const HF_VOICE_BASE =
  'https://huggingface.co/diffusionstudio/piper-voices/resolve/main/'

const MIME: Record<string, string> = {
  '.mjs': 'text/javascript',
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream',
  '.json': 'application/json',
}

/** Serve /ort, /piper, and piper-plus WASM as raw static files (skip Vite transform). */
function staticWasmAssets(root: string): Plugin {
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    const url = req.url?.split('?')[0] ?? ''
    let dir: string | null = null
    let rel = ''

    if (url.startsWith('/ort/')) {
      dir = join(root, 'public/ort')
      rel = url.slice('/ort/'.length)
    } else if (url.startsWith('/piper/')) {
      dir = join(root, 'public/piper')
      rel = url.slice('/piper/'.length)
    } else if (url.startsWith('/piper-plus-wasm/')) {
      dir = join(root, 'public/piper-plus-wasm')
      rel = url.slice('/piper-plus-wasm/'.length)
    } else {
      next()
      return
    }

    // prevent path traversal
    if (!rel || rel.includes('..') || rel.includes('\\') || rel.includes('/')) {
      res.statusCode = 400
      res.end('Bad request')
      return
    }

    const filePath = join(dir, rel)
    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      res.statusCode = 404
      res.end('Not found')
      return
    }

    const type = MIME[extname(filePath)] || 'application/octet-stream'
    res.statusCode = 200
    res.setHeader('Content-Type', type)
    // cross-origin (not same-origin): ORT may load these into workers/module imports under COEP
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    createReadStream(filePath).pipe(res)
  }

  return {
    name: 'static-wasm-assets',
    // Register before Vite's internal transform middleware
    configureServer(server) {
      server.middlewares.use(handler)
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler)
    },
  }
}

/**
 * piper-plus G2P uses native JSON module import attributes, which Chrome rejects
 * when Vite serves `*.json?import` as JS. Strip the attributes so Vite's JSON
 * transform (default export) is used instead.
 */
function fixPiperPlusJsonImports(): Plugin {
  const re =
    /import\(([^,]+),\s*\{\s*with:\s*\{\s*type:\s*["']json["']\s*\}\s*\}\s*\)/g
  return {
    name: 'fix-piper-plus-json-imports',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('@piper-plus/g2p')) return null
      if (!re.test(code)) return null
      re.lastIndex = 0
      return {
        code: code.replace(re, 'import($1)'),
        map: null,
      }
    },
  }
}

/**
 * Same-origin proxy for Piper models.
 * Disk-caches under .piper-cache so language switches / reloads skip Hugging Face.
 */
function piperVoiceProxy(root: string): Plugin {
  const cacheRoot = join(root, '.piper-cache')

  function cachePathFor(rel: string): string | null {
    if (!rel || rel.includes('..') || rel.includes('\\') || rel.startsWith('/')) {
      return null
    }
    return join(cacheRoot, rel)
  }

  function contentTypeFor(path: string): string {
    if (path.endsWith('.json')) return 'application/json'
    if (path.endsWith('.onnx')) return 'application/octet-stream'
    return 'application/octet-stream'
  }

  function sendFile(res: ServerResponse, filePath: string, type: string): void {
    const size = statSync(filePath).size
    res.statusCode = 200
    res.setHeader('content-type', type)
    res.setHeader('content-length', String(size))
    res.setHeader('cross-origin-resource-policy', 'cross-origin')
    res.setHeader('cache-control', 'public, max-age=31536000, immutable')
    createReadStream(filePath).pipe(res)
  }

  return {
    name: 'piper-voice-proxy',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/piper-voices/')) {
          next()
          return
        }
        const path = req.url.slice('/piper-voices/'.length).split('?')[0]
        const cached = cachePathFor(path)
        if (!cached) {
          res.statusCode = 400
          res.end('Bad request')
          return
        }

        try {
          if (existsSync(cached) && statSync(cached).isFile()) {
            sendFile(res, cached, contentTypeFor(path))
            return
          }

          const url = HF_VOICE_BASE + path
          const upstream = await fetch(url, { redirect: 'follow' })
          if (!upstream.ok) {
            res.statusCode = upstream.status
            res.setHeader('content-type', 'text/plain')
            res.end(`Piper voice fetch failed (${upstream.status})`)
            return
          }

          const type =
            contentTypeFor(path) ||
            upstream.headers.get('content-type') ||
            'application/octet-stream'
          const buf = Buffer.from(await upstream.arrayBuffer())
          mkdirSync(dirname(cached), { recursive: true })
          writeFileSync(cached, buf)

          res.statusCode = 200
          res.setHeader('content-type', type)
          res.setHeader('content-length', String(buf.byteLength))
          res.setHeader('cross-origin-resource-policy', 'cross-origin')
          res.setHeader('cache-control', 'public, max-age=31536000, immutable')
          res.end(buf)
        } catch (err) {
          res.statusCode = 502
          res.setHeader('content-type', 'text/plain')
          res.end(`Piper voice proxy error: ${String(err)}`)
        }
      })
    },
  }
}

/**
 * General Hugging Face proxy for MMS-TTS / piper-plus model files (COEP-safe).
 * Disk-caches under .hf-cache.
 */
function huggingfaceProxy(root: string): Plugin {
  const cacheRoot = join(root, '.hf-cache')

  function cachePathFor(rel: string): string | null {
    if (!rel || rel.includes('..') || rel.includes('\\')) return null
    return join(cacheRoot, rel)
  }

  function contentTypeFor(path: string): string {
    if (path.endsWith('.json')) return 'application/json'
    if (path.endsWith('.onnx') || path.endsWith('.bin'))
      return 'application/octet-stream'
    if (path.endsWith('.wasm')) return 'application/wasm'
    if (path.endsWith('.mjs') || path.endsWith('.js')) return 'text/javascript'
    return 'application/octet-stream'
  }

  return {
    name: 'huggingface-proxy',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/hf/')) {
          next()
          return
        }
        const raw = req.url.slice('/hf/'.length).split('?')[0]
        const cached = cachePathFor(raw)
        if (!cached) {
          res.statusCode = 400
          res.end('Bad request')
          return
        }

        try {
          if (existsSync(cached) && statSync(cached).isFile()) {
            const size = statSync(cached).size
            res.statusCode = 200
            res.setHeader('content-type', contentTypeFor(raw))
            res.setHeader('content-length', String(size))
            res.setHeader('cross-origin-resource-policy', 'cross-origin')
            res.setHeader('cache-control', 'public, max-age=31536000, immutable')
            createReadStream(cached).pipe(res)
            return
          }

          let upstreamUrl: string
          if (raw.startsWith('lfs/')) {
            // lfs/<host>/<path>
            const rest = raw.slice('lfs/'.length)
            const slash = rest.indexOf('/')
            if (slash < 0) {
              res.statusCode = 400
              res.end('Bad LFS path')
              return
            }
            upstreamUrl = `https://${rest.slice(0, slash)}${rest.slice(slash)}`
          } else {
            upstreamUrl = `https://huggingface.co/${raw}`
          }

          const upstream = await fetch(upstreamUrl, { redirect: 'follow' })
          if (!upstream.ok) {
            res.statusCode = upstream.status
            res.setHeader('content-type', 'text/plain')
            res.end(`HF fetch failed (${upstream.status}) for ${raw}`)
            return
          }
          const buf = Buffer.from(await upstream.arrayBuffer())
          mkdirSync(dirname(cached), { recursive: true })
          writeFileSync(cached, buf)

          res.statusCode = 200
          res.setHeader(
            'content-type',
            upstream.headers.get('content-type') || contentTypeFor(raw),
          )
          res.setHeader('content-length', String(buf.byteLength))
          res.setHeader('cross-origin-resource-policy', 'cross-origin')
          res.setHeader('cache-control', 'public, max-age=31536000, immutable')
          res.end(buf)
        } catch (err) {
          res.statusCode = 502
          res.setHeader('content-type', 'text/plain')
          res.end(`HF proxy error: ${String(err)}`)
        }
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    fixPiperPlusJsonImports(),
    staticWasmAssets(process.cwd()),
    piperVoiceProxy(process.cwd()),
    huggingfaceProxy(process.cwd()),
  ],
  server: {
    // Vite 8 blocks unknown Host headers with 403. Allow LAN/hostname
    // access (e.g. http://piwinix:5174/) as well as 127.0.0.1.
    allowedHosts: true,
    headers: isolationHeaders,
    hmr: {
      overlay: true,
    },
  },
  preview: {
    headers: isolationHeaders,
  },
  optimizeDeps: {
    // Keep WASM-heavy TTS stacks out of the dep optimizer
    exclude: [
      '@mintplex-labs/piper-tts-web',
      'onnxruntime-web',
      '@huggingface/transformers',
      'piper-plus',
      '@piper-plus/g2p',
      'ephone',
      '@spelling-creator/spellophone',
    ],
  },
})

