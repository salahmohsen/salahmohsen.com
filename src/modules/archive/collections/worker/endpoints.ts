import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Endpoint } from 'payload'
import { ENV } from 'varlock/env'
import { z } from 'zod'
import { processingPath } from '../../model/processing'
import { ownerRequest, denied, reply } from '../owner-request'
import { processing, savedEntry } from './processing'
import { control, controlInput, next, finish } from './queue'

const envelope = z.strictObject({
  message: z.string().max(64000),
  signature: z.string().regex(/^[a-f0-9]{64}$/u),
})
const time = z.int().positive()
const command = z.union([
  z.strictObject({ action: z.literal('next'), time }),
  z.strictObject({ action: z.literal('finish'), time, ticket: z.uuid(), output: z.unknown() }),
])
const conflict = () => reply({ error: 'Unavailable' }, 409)

const configured = () => ENV.VOYAGE_API_KEY && !ENV.VOYAGE_BASE_URL && ENV.ARCHIVE_WORKER_KEY

const signedMessage = async (req: Parameters<Endpoint['handler']>[0]) => {
  const key = configured()
  if (!key || req.user || req.headers.get('authorization') || req.headers.get('cookie'))
    return denied()
  const parsed = envelope.safeParse(await req.json?.().catch(() => null))
  if (!parsed.success) return denied()
  const { message, signature } = parsed.data
  const expected = createHmac('sha256', key).update(message).digest()
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return denied()
  return message
}

const run: Endpoint['handler'] = async (req) => {
  const message = await signedMessage(req)
  if (typeof message !== 'string') return message
  try {
    const input = command.safeParse(JSON.parse(message))
    if (!input.success) return reply({ error: 'Invalid request' }, 400)
    const args = input.data
    if (Math.abs(Date.now() - args.time) > 60000) return denied()
    const result =
      args.action === 'next'
        ? await next(req, args.time)
        : await finish(req, args.ticket, args.output)
    return result ? reply(result) : denied()
  } catch {
    return conflict()
  }
}

const entryStatus = ownerRequest(savedEntry, processing, conflict)

export const workerEndpoints: Endpoint[] = [
  {
    path: processingPath,
    method: 'post',
    handler: (req) =>
      req.headers.has('cookie') && !req.headers.has('authorization') ? entryStatus(req) : denied(),
  },
  {
    path: '/archive/worker',
    method: 'post',
    handler: ownerRequest(controlInput, control, conflict),
  },
  { path: '/archive/worker/run', method: 'post', handler: run },
]
