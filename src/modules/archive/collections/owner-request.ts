import type { PayloadRequest } from 'payload'
import { ENV } from 'varlock/env'
import type { z } from 'zod'

export const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
export const denied = () => reply({ error: 'Forbidden' }, 403)

export const ownerRequest =
  <T>(
    schema: z.ZodType<T>,
    execute: (req: PayloadRequest, input: T) => Promise<unknown>,
    failure: () => Response,
  ) =>
  async (req: PayloadRequest) => {
    if (
      req.user?.collection !== 'users' ||
      req.headers.get('origin') !== (ENV.SERVER_URL ?? new URL(req.url!).origin)
    )
      return denied()
    if (req.headers.get('content-type')?.split(';')[0] !== 'application/json')
      return reply({ error: 'JSON required' }, 415)
    const parsed = schema.safeParse(await req.json?.().catch(() => null))
    if (!parsed.success) return reply({ error: 'Invalid request' }, 400)
    try {
      const result = await execute(req, parsed.data)
      return result instanceof Response ? result : reply(result)
    } catch {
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
