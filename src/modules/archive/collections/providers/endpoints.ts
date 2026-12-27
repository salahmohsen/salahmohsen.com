import { enrichWideEvent } from '@/core/server/evlog'
import { sql } from '@payloadcms/db-postgres'
import { timingSafeEqual } from 'node:crypto'
import type { Endpoint, PayloadRequest } from 'payload'
import { ENV } from 'varlock/env'

import {
  providerPath,
  providerRequest,
  type ProviderAction as Action,
} from '../../model/provider-request'
import { inTransaction, txRows } from '../db'
import { ownerRequest, reply, denied } from '../owner-request'
import { attribution, branding, externalLookup, localSearch } from './lookup'
import { reconcile, writeState } from './reconcile'
import { accountApproval, historyStart, traktSnapshot } from './trakt'
import { authorization } from './trakt-auth'

type Checkpoint = {
  account: string
  last: number
  full: number
  review: unknown[]
  missing: number[]
}
const checkpoint = 'archive:trakt:checkpoint'

const persist = async (
  req: PayloadRequest,
  { account, now }: { account: string; now: number },
  report: Awaited<ReturnType<typeof reconcile>>,
  incremental?: Checkpoint,
) => {
  const { review, missing } = report
  const combined = incremental ? [...incremental.review, ...review] : review
  const unique = new Map(combined.map((item) => [JSON.stringify(item), item]))
  await writeState(req, checkpoint, {
    account,
    last: now,
    full: incremental?.full ?? now,
    review: [...unique.values()],
    missing: incremental?.missing ?? missing,
  })
}

const sync = async (
  req: PayloadRequest,
  input: Extract<Action, { action: 'sync' }>,
  {
    clientId,
    token,
    storageKey,
    scheduled,
  }: { clientId: string; token: string; storageKey: string; scheduled: boolean },
  prior?: Checkpoint,
) => {
  const now = Date.now()
  const start = input.full ? undefined : historyStart(now, prior?.last, prior?.full)
  const { records, account } = await traktSnapshot(clientId, token, start, prior?.account)
  const approval = accountApproval(storageKey, account, input.apply && !scheduled, input.approval)
  const report = await reconcile(req, {
    records,
    apply: input.apply,
    origin: 'trakt',
    full: !start,
  })
  if (input.apply) await persist(req, { account, now }, report, start ? prior : undefined)
  return { full: !start, approval, ...report }
}

const configured = (req: PayloadRequest) => {
  const { TRAKT_CLIENT_ID, TRAKT_STORAGE_KEY, TRAKT_REDIRECT_URI } = ENV
  if (!TRAKT_CLIENT_ID || !TRAKT_STORAGE_KEY || !TRAKT_REDIRECT_URI)
    throw new Error('Missing configuration')
  return {
    storageKey: TRAKT_STORAGE_KEY,
    clientId: TRAKT_CLIENT_ID,
    auth: authorization(req.payload, TRAKT_CLIENT_ID, TRAKT_STORAGE_KEY, TRAKT_REDIRECT_URI),
  }
}

const sessionState = (req: PayloadRequest) =>
  ENV.TRAKT_CLIENT_ID && ENV.TRAKT_STORAGE_KEY && ENV.TRAKT_REDIRECT_URI
    ? configured(req).auth.status()
    : 'unconfigured'

const syncStatus = async (req: PayloadRequest, prior?: Checkpoint) => {
  const { last, full, review, missing } = prior ?? {}
  const state = await sessionState(req)
  return { last, full, review, missing, attribution, state }
}

const traktAction = async (
  req: PayloadRequest,
  input: Extract<Action, { action: 'begin' | 'poll' | 'status' | 'sync' | 'disconnect' }>,
  scheduled: boolean,
) => {
  const { rows } = await txRows(
    req,
    sql`SELECT pg_try_advisory_xact_lock(hashtext('archive:trakt')) AS acquired`,
  )
  if (!rows[0]?.acquired) throw new Error('Busy')
  const prior = (await req.payload.kv.get<Checkpoint>(checkpoint)) ?? undefined
  if (input.action === 'status') return syncStatus(req, prior)
  const { auth, clientId, storageKey } = configured(req)
  if (input.action === 'disconnect') {
    await auth.disconnect()
    return syncStatus(req, prior)
  }
  if (input.action === 'begin') return auth.begin()
  if (input.action === 'poll') return auth.poll()
  if (scheduled && !prior) throw new Error('Initial owner sync required')
  return sync(req, input, { clientId, storageKey, scheduled, token: await auth.access() }, prior)
}

export { firecrawl } from './firecrawl'

const books = 'archive:books:disabled'
async function bookStatus(req: PayloadRequest, enabled?: boolean) {
  if (enabled !== undefined) await req.payload.kv.set(books, !enabled)
  return {
    configured: Boolean(ENV.GOOGLE_BOOKS_API_KEY),
    enabled: !(await req.payload.kv.get(books)),
  }
}
const execute = async (req: PayloadRequest, input: Action, scheduled = false) => {
  if (input.action === 'books') {
    return bookStatus(req, input.enabled)
  }
  if (input.action === 'local') return localSearch(req, input)
  if ('type' in input && input.type === 'book' && (await req.payload.kv.get(books)))
    throw new Error('Disabled')
  if (input.action === 'branding') return branding(input.type)
  if (input.action === 'external' || input.action === 'select') {
    const lookup = await externalLookup(input)
    if (input.action === 'external' || !lookup.work) return lookup
    const records = [{ work: lookup.work, events: [] }]
    return inTransaction(req, () =>
      reconcile(req, { records, selection: input.target, apply: input.apply }),
    )
  }
  return inTransaction(req, () => traktAction(req, input, scheduled))
}

const failure = () => {
  enrichWideEvent({ archive: { outcome: 'error' } })
  return reply(
    { error: 'Provider operation failed. Check configuration, authorization and input.' },
    502,
  )
}

const owner = ownerRequest(
  'providers',
  providerRequest,
  (req, input) => {
    enrichWideEvent({ archive: { action: input.action } })
    return execute(req, input)
  },
  failure,
)

const schedule: Endpoint['handler'] = async (req) => {
  enrichWideEvent({ archive: { route: 'providers_run', job: 'trakt_sync' } })
  const key = ENV.TRAKT_SCHEDULE_KEY
  const supplied = Buffer.from(req.headers.get('x-archive-schedule') ?? '')
  if (
    !key ||
    supplied.length !== Buffer.byteLength(key) ||
    !timingSafeEqual(supplied, Buffer.from(key))
  )
    return denied()
  try {
    await execute(req, { action: 'sync', apply: true, full: false }, true)
    enrichWideEvent({ archive: { outcome: 'ok' } })
    return reply({ ok: true })
  } catch {
    return failure()
  }
}

export const providerEndpoints: Endpoint[] = [
  { path: providerPath, method: 'post', handler: owner },
  { path: providerPath + '/run', method: 'post', handler: schedule },
]
