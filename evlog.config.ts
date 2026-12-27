import { defineEvlog } from 'evlog'

const forbidden = [
  'authorization',
  'cookie',
  'cookies',
  'headers',
  'query',
  'search',
  'body',
  'requestBody',
  'responseBody',
  'prompt',
  'content',
  'diary',
  'document',
  'documents',
  'messages',
  'payload',
]
const sensitive = [...forbidden, 'set-cookie', 'apiKey', 'api_key', 'x-api-key']

export const telegramPath = '/api/archive/conversation/telegram'

const assetPrefixes = ['assets', '_build', '@vite', '@fs', '@id', 'node_modules']
const assetFiles = ['/favicon.ico', '/robots.txt']
const exactPaths = new Set([
  ...assetFiles,
  '/',
  '/en',
  '/ar',
  '/admin',
  '/admin/login',
  '/admin/logout',
  '/admin/forgot',
  '/admin/create-first-user',
  '/admin/account',
  '/api/mcp',
  '/api/graphql',
  '/api/graphql-playground',
  '/api/access',
  '/api/archive/reading',
  '/api/archive/browse',
  '/api/archive/capture',
  '/api/archive/providers',
  '/api/archive/providers/run',
  '/api/archive/worker',
  '/api/archive/worker/entry',
  '/api/archive/worker/run',
  '/api/archive/conversation',
  telegramPath,
  '/api/archive/invitation',
  '/api/archive/telegram',
  '/api/archive/discoveries',
])
const ALLOWLISTED_COLLECTIONS = new Set([
  'users',
  'agents',
  'media',
  'private-media',
  'folders',
  'tags',
  'entries',
  'sources',
  'encounters',
  'inquiries',
  'projects',
  'people',
  'life-events',
  'claims',
  'mentions',
  'connections',
  'creative-seeds',
  'discoveries',
  'payload-mcp-api-keys',
  'payload-preferences',
  'payload-locked-documents',
  'payload-migrations',
  'payload-query-presets',
])
const ALLOWLISTED_GLOBALS = new Set(['archive-profile'])
const SAFE_COLLECTION_ACTIONS = new Set([
  'me',
  'login',
  'logout',
  'count',
  'refresh-token',
  'forgot-password',
  'reset-password',
  'first-register',
  'unlock',
  'versions',
  'duplicate',
])

function normalizeAdminPath(parts: string[]) {
  const [, section, slug = ''] = parts
  if (section === 'reset' || section === 'verify') return `/admin/${section}/:token`
  if (section === 'globals' && ALLOWLISTED_GLOBALS.has(slug)) return `/admin/globals/${slug}`
  if (section !== 'collections' || !ALLOWLISTED_COLLECTIONS.has(slug)) return '/admin/*'
  return normalizeAdminCollection(slug, parts[3], parts.length)
}

function normalizeAdminCollection(slug: string, action: string | undefined, length: number) {
  const root = `/admin/collections/${slug}`
  if (!action) return root
  return action === 'create' && length === 4 ? root + '/create' : root + '/:id'
}

function normalizeCollectionPath(root: string, action: string, deeper: boolean) {
  if (!action) return root
  if (action === 'file') return root + '/file/:filename'
  if (action === 'verify') return root + '/verify/:token'
  if (!SAFE_COLLECTION_ACTIONS.has(action)) return root + '/:id'
  return `${root}/${action}${deeper ? '/:id' : ''}`
}

function normalizeApiPath(parts: string[]) {
  const [, collection = '', action = ''] = parts
  const deeper = parts.length > 3
  if (collection === 'payload-preferences') return '/api/payload-preferences/:key'
  if (collection === 'globals' && ALLOWLISTED_GLOBALS.has(action)) {
    return `/api/globals/${action}${deeper ? '/*' : ''}`
  }
  if (!ALLOWLISTED_COLLECTIONS.has(collection)) return '/api/*'
  return normalizeCollectionPath('/api/' + collection, action, deeper)
}

export function normalizeRoutePath(rawUrl: string) {
  let pathname: string
  try {
    pathname = new URL(rawUrl, 'http://localhost').pathname
  } catch {
    return '/invalid-url'
  }
  const path = pathname.replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/'
  if (exactPaths.has(path)) return path
  const parts = path.slice(1).split('/', 5)
  const prefix = parts[0] ?? ''
  if (assetPrefixes.includes(prefix)) return `/${prefix}/_`
  if (prefix === '_serverFn') return '/_serverFn/:id'
  if (prefix === 'admin') return normalizeAdminPath(parts)
  if (prefix === 'api') return normalizeApiPath(parts)
  return '/:unmatched'
}

const SAFE_ERROR_NAMES = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'ReferenceError',
  'URIError',
  'EvalError',
  'AbortError',
  'TimeoutError',
  'EvlogError',
  'APIError',
  'ValidationError',
  'Forbidden',
  'NotFound',
  'AuthenticationError',
  'LockedAuth',
])

function readDataProperty(target: unknown, key: string) {
  if (!target || (typeof target !== 'object' && typeof target !== 'function')) return undefined
  try {
    let current: object | null = target
    while (current && current !== Object.prototype) {
      const descriptor = Object.getOwnPropertyDescriptor(current, key)
      if (descriptor) return 'value' in descriptor ? (descriptor.value as unknown) : undefined
      current = Object.getPrototypeOf(current)
    }
  } catch {
    return undefined
  }
  return undefined
}

export function safeHttpErrorStatus(error: unknown) {
  for (const key of ['status', 'statusCode']) {
    const value = readDataProperty(error, key)
    if (typeof value === 'number' && Number.isInteger(value) && value >= 400 && value <= 599)
      return value
  }
  return undefined
}

export function safeErrorName(error: unknown) {
  const name = readDataProperty(error, 'name')
  return typeof name === 'string' && SAFE_ERROR_NAMES.has(name) ? name : 'Error'
}

export function safeErrorMetadata(error: unknown) {
  const status = safeHttpErrorStatus(error)
  return {
    name: safeErrorName(error),
    message: 'Unhandled request error',
    ...(status !== undefined && { status }),
  }
}

export default defineEvlog({
  service: 'salahmohsen-com',
  pretty: false,
  stringify: true,
  exclude: [...assetPrefixes.map((prefix) => `/${prefix}/**`), ...assetFiles],
  sampling: { rates: { info: 100 }, keep: [{ status: 400 }] },
  redact: {
    builtins: [
      'creditCard',
      'email',
      'ipv4',
      'phone',
      'jwt',
      'bearer',
      'apiKeys',
      'privateKey',
      'urlPassword',
      'iban',
      'secrets',
    ],
    paths: sensitive.flatMap((key) => [key, `**.${key}`]),
    patterns: [/[?&][^=\s"'<>]+=[^&\s"'<>]*/g],
    transform(event) {
      for (const key of ['path', 'route']) {
        if (typeof event[key] === 'string') event[key] = normalizeRoutePath(event[key])
      }
      for (const key of forbidden) delete event[key]
      if (event.error !== undefined) event.error = safeErrorMetadata(event.error)
    },
  },
})
