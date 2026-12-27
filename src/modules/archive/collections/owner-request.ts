import { enrichWideEvent } from '@/core/server/evlog'
import type { PayloadRequest } from 'payload'
import { ENV } from 'varlock/env'
import type { z } from 'zod'

export const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
export function denied() {
  enrichWideEvent({ archive: { outcome: 'denied' } })
  return reply({ error: 'Forbidden' }, 403)
}

type OwnerRoute =
  | 'conversation'
  | 'reading'
  | 'capture'
  | 'browse'
  | 'invitation'
  | 'discoveries'
  | 'providers'
  | 'worker_entry'
  | 'worker_control'

export const ownerRequest =
  <T>(
    route: OwnerRoute,
    schema: z.ZodType<T>,
    execute: (req: PayloadRequest, input: T) => Promise<unknown>,
    failure: () => Response,
  ) =>
  async (req: PayloadRequest) => {
    enrichWideEvent({ archive: { route } })
    if (
      req.user?.collection !== 'users' ||
      req.headers.get('origin') !== (ENV.SERVER_URL ?? new URL(req.url!).origin)
    )
      return denied()
    if (req.headers.get('content-type')?.split(';')[0] !== 'application/json') {
      enrichWideEvent({ archive: { outcome: 'unsupported_media' } })
      return reply({ error: 'JSON required' }, 415)
    }
    const parsed = schema.safeParse(await req.json?.().catch(() => null))
    if (!parsed.success) {
      enrichWideEvent({ archive: { outcome: 'invalid_request' } })
      return reply({ error: 'Invalid request' }, 400)
    }
    try {
      const result = await execute(req, parsed.data)
      if (result instanceof Response) return result
      enrichWideEvent({ archive: { outcome: 'ok' } })
      return reply(result)
    } catch {
      enrichWideEvent({ archive: { failed: true } })
      return failure()
    }
  }

export function trustedReader(req: PayloadRequest, pin: string | undefined) {
  const user = req.user
  if (
    pin &&
    user?.collection === 'agents' &&
    user.scopedReader === true &&
    req.headers.get('authorization')?.startsWith('agents API-Key ') &&
    !req.headers.has('cookie') &&
    !req.headers.has('origin')
  )
    return user
  return undefined
}
