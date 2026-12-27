import { AsyncLocalStorage } from 'node:async_hooks'
import {
  createLogger,
  initLogger,
  mergeEvlogConfig,
  toLoggerConfig,
  toMiddlewareOptions,
  type EvlogConfig,
  type LogLevel,
} from 'evlog'
import {
  getRedactConfig,
  defineFrameworkIntegration,
  shouldDeferEmitForResponse,
  type MiddlewareLoggerResult,
} from 'evlog/toolkit'
import { createLoggerStorage } from 'evlog/toolkit/storage'

import evlogConfig, {
  normalizeRoutePath,
  safeErrorMetadata,
  safeHttpErrorStatus,
  telegramPath,
} from '../../../evlog.config'

export { safeErrorName } from '../../../evlog.config'

export type EvlogRecordingOptions = Pick<EvlogConfig, 'drain' | 'silent'>
export type SafeLogValue = string | number | boolean | SafeLogFields | readonly SafeLogValue[]
export type SafeLogFields = { [key: string]: SafeLogValue | undefined }
export type WideEventContext = {
  set: (fields: SafeLogFields) => void
  setLevel: (level: LogLevel) => void
}

const { storage, getLogger } = createLoggerStorage(
  'request context. Make sure the server entry runs withEvlogRequest().',
  'salahmohsen:evlog',
)
const listStorage = new AsyncLocalStorage<Map<string, SafeLogFields[]>>()
let configured = false
let activeRedact: ReturnType<typeof getRedactConfig>

function resolveRecordingConfig(options?: EvlogRecordingOptions) {
  if (!options) return evlogConfig
  const { drain, silent } = options
  return mergeEvlogConfig(evlogConfig, {
    ...(drain !== undefined && { drain }),
    ...(silent !== undefined && { silent }),
  })
}

export function configureEvlog(options?: EvlogRecordingOptions) {
  const config = resolveRecordingConfig(options)
  initLogger(toLoggerConfig(config))
  activeRedact = getRedactConfig()
  configured = true
}

function ensureEvlogConfigured() {
  if (!configured || !activeRedact || getRedactConfig() !== activeRedact) configureEvlog()
}

export function enrichWideEvent(fields: SafeLogFields) {
  getLogger()?.set(fields)
}

export function hasWideEventCollector(key: string) {
  return Boolean(listStorage.getStore()?.has(key))
}

export function recordWideEventItem(key: string, item: SafeLogFields) {
  const items = listStorage.getStore()?.get(key)
  if (!items) return false
  items.push(item)
  return true
}

export function withWideEvent<T>(
  event: string,
  initial: SafeLogFields,
  run: (ctx: WideEventContext) => Promise<T>,
  options?: { collectors?: readonly string[] },
) {
  ensureEvlogConfigured()
  const logger = createLogger({ event, ...initial })
  const lists = new Map<string, SafeLogFields[]>(
    (options?.collectors ?? []).map((key) => [key, []]),
  )
  return storage.run(logger, () =>
    listStorage.run(lists, async () => {
      try {
        return await run({
          set: (fields) => logger.set(fields),
          setLevel: (level) => logger.setLevel(level),
        })
      } finally {
        for (const [key, items] of lists) logger.set({ [key]: items })
        logger.emit()
      }
    }),
  )
}

type Next = () => Response | Promise<Response>

export function isQuietSuccessPath(pathname: string) {
  return pathname === telegramPath || pathname === telegramPath + '/'
}

function sanitizeCaughtError(error: unknown) {
  const metadata = safeErrorMetadata(error)
  const sanitized = Object.assign(new Error(metadata.message), metadata)
  sanitized.stack = undefined
  return sanitized
}

export function toSafeStartError(error: unknown) {
  if (error instanceof Response) return error
  const status = safeHttpErrorStatus(error) ?? 500
  const safe = Object.assign(new Error('HTTPError'), { status })
  safe.stack = undefined
  return safe
}

function observeStreamingResponse(
  response: Response,
  finish: MiddlewareLoggerResult['finish'],
  recordStatus: (response: Response) => { status: number },
) {
  if (!response.body || response.body.locked) {
    void finish(recordStatus(response)).catch(() => undefined)
    return response
  }
  const reader = response.body.getReader()
  let settled = false
  function settle(error?: Error) {
    if (settled) return
    settled = true
    const result = error ? { status: response.status, error } : recordStatus(response)
    void finish(result).catch(() => undefined)
  }

  const observedBody = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          settle()
          controller.close()
        } else {
          controller.enqueue(value)
        }
      } catch (error) {
        settle(sanitizeCaughtError(error))
        controller.error(error)
      }
    },
    async cancel(reason) {
      try {
        await reader.cancel(reason)
      } finally {
        settle()
      }
    },
  })
  const headers = new Headers(response.headers)
  headers.delete('transfer-encoding')
  return new Response(observedBody, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

export function createEvlogRequestHandler(options?: EvlogRecordingOptions) {
  configureEvlog(options)
  const config = resolveRecordingConfig(options)
  const integration = defineFrameworkIntegration<{ request: Request; pathname: string }>({
    name: 'salahmohsen-com',
    storage,
    attachLogger: () => undefined,
    extractRequest: ({ request, pathname }) => ({
      method: request.method,
      path: pathname,
      requestId: crypto.randomUUID(),
    }),
  })

  return async function handleRequest(request: Request, next: Next) {
    const pathname = normalizeRoutePath(request.url)
    const { skipped, runWith, logger, finish } = integration.start(
      { request, pathname },
      toMiddlewareOptions(config),
    )
    if (skipped) return runWith(next)

    function recordStatus({ status }: Response) {
      if (isQuietSuccessPath(pathname) && status < 400) logger.discard()
      return { status }
    }

    let response: Response
    try {
      response = await runWith(next)
    } catch (error) {
      const result =
        error instanceof Response ? recordStatus(error) : { error: sanitizeCaughtError(error) }
      await finish(result).catch(() => undefined)
      throw error
    }
    if (shouldDeferEmitForResponse(response)) {
      return observeStreamingResponse(response, finish, recordStatus)
    }
    await finish(recordStatus(response))
    return response
  }
}

let handler: ReturnType<typeof createEvlogRequestHandler> | undefined

export function withEvlogRequest(request: Request, next: Next) {
  handler ??= createEvlogRequestHandler()
  return handler(request, next)
}
