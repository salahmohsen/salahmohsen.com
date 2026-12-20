import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { serveStatic } from 'srvx/static'

// WARNING: srvx serves an entry's sibling public directory before its middleware.
if (existsSync(new URL('./public', import.meta.url))) {
  throw new Error('Only dist/client may serve static files. Remove scripts/public.')
}

const output = new URL('../dist/server/', import.meta.url)
const { default: app, ...options } = await import(new URL('server.js', output))
const { default: manifest } = await import(new URL('__vite_rsc_assets_manifest.js', output))
const scripts = new Set(
  [manifest.clientEntryDeps, ...Object.values(manifest.clientReferenceDeps)]
    .flatMap((dependencies) => dependencies.js)
    .filter((path) => /^\/assets\/[^/]+-[\w-]{8}\.js$/.test(path)),
)
const files = serveStatic({ dir: resolve(import.meta.dirname, '../dist/client') })

async function clientAssets(request, next) {
  let served = true
  const response = await files(request, () => {
    served = false
    return next()
  })
  if (served && response.ok && scripts.has(new URL(request.url).pathname)) {
    response.headers.set('Cache-Control', 'public, max-age=31536000, immutable')
  }
  return response
}

const server = {
  ...app,
  ...options,
  middleware: [clientAssets, ...(options.middleware ?? app.middleware ?? [])],
}

export default server
