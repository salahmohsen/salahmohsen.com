import { initLogger, toLoggerConfig, toMiddlewareOptions, type EvlogConfig } from 'evlog'
import {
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

export function createEvlogRequestHandler(config: EvlogConfig = evlogConfig) {
  initLogger(toLoggerConfig(config))
  const { storage } = createLoggerStorage(
    'request context. Make sure the server entry runs withEvlogRequest().',
    'salahmohsen:evlog',
  )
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
