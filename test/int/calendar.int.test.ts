import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { handleEndpoints } from 'payload'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { revoke } from '@/modules/archive/collections/access/permits'
import { calendarEndpoints } from '@/modules/archive/collections/providers/calendar'
import { calendarPath } from '@/modules/archive/model/calendar'
import { archiveMcp } from '../archive-mcp.test-utils'

const archive = archiveMcp()
const origin = process.env.SERVER_URL ?? 'http://localhost'
const calendar = 'c'.repeat(64)
const allow = { action: 'allow', calendar }
const slot = 'archive:google-calendar'
let owner: number
let cookie: string

const request = (body: object, headers: Record<string, string>, path = calendarPath) => {
  const url = new URL('/api' + path, origin)
  return handleEndpoints({
    request: new Request(url, {
      body: JSON.stringify(body),
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
    }),
    config: archive.sanitized,
  })
}
const control = (body: object) => request(body, { origin, cookie })
const disconnect = () => control({ action: 'disconnect' })
const status = async () => (await control({ action: 'status' })).json()
async function connect() {
  const response = await control(allow)
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toContain('no-store')
  const { key } = await response.json()
  return (body: object) => request(body, { 'x-brain-calendar': key }, calendarPath + '/window')
}

beforeAll(async () => {
  const { payload, sanitized } = archive
  const data = { email: archive.tag + '@example.com', password: randomUUID() }
  const account = await payload.create({ data, collection: 'users', overrideAccess: true })
  owner = account.id
  const login = await payload.login({ data, collection: 'users' })
  cookie = sanitized.cookiePrefix + '-token=' + login.token
  expect(await status()).toEqual({ state: 'unconfigured' })
  expect((await control(allow)).ok).toBe(false)
  sanitized.endpoints.unshift(...calendarEndpoints(owner))
})
afterEach(async () => {
  expect((await disconnect()).ok).toBe(true)
})
afterAll(async () => {
  await archive.payload.delete({ collection: 'users', id: owner, overrideAccess: true })
})

const base = Date.now() - 60000
const date = (seconds: number) => new Date(base + seconds * 1000).toISOString()
const windowAt = (time: number, ...events: object[]) => ({
  calendar,
  from: date(time),
  until: date(time + 604800),
  events,
})
const single = {
  status: 'confirmed',
  id: '1'.repeat(64),
  updated: date(-20),
  start: date(120),
  end: date(900),
}
const occurrence = { ...single, id: '2'.repeat(64), instance: '3'.repeat(64), status: 'tentative' }

it('requires a live owner grant for the exact calendar and rejects extra private fields', async () => {
  expect(await status()).toEqual({ state: 'off' })
  expect(
    (await request(allow, { origin, cookie, authorization: 'JWT ' + cookie.split('=')[1] })).ok,
  ).toBe(false)
  expect((await request(allow, { origin: 'https://other.invalid', cookie })).status).toBe(403)
  const authorization = 'agents API-Key ' + archive.agentKey
  expect((await request(allow, { origin, authorization })).status).toBe(403)
  expect((await request(allow, { 'x-brain-calendar': calendar })).status).toBe(403)
  const send = await connect()
  expect((await control(allow)).status).toBe(409)
  const first = windowAt(0, single)
  expect(
    (await request(first, { 'x-brain-calendar': calendar }, calendarPath + '/window')).status,
  ).toBe(403)
  expect((await send({ ...first, calendar: single.id })).status).toBe(403)
  for (const invalid of [
    { ...first, nextPageToken: 'more' },
    windowAt(1, { ...single, description: 'do not persist' }),
    windowAt(1, { ...single, start: '2026-01-01T09:00:00' }),
    windowAt(1, { ...single, start: '2026-02-30', end: '2026-03-02' }),
    windowAt(1, { ...single, end: single.start }),
    windowAt(1, occurrence, { ...occurrence, id: single.id }),
    windowAt(1, { id: single.id, status: 'cancelled', start: single.start }),
  ])
    expect((await send(invalid)).ok).toBe(false)
  expect(await status()).toEqual({ state: 'allowed', fingerprint: calendar.slice(0, 12) })
})

it('reconciles complete windows, moved exceptions, unversioned tombstones and lost replies', async () => {
  const send = await connect()
  const allDay = {
    ...single,
    id: '4'.repeat(64),
    start: date(86400).slice(0, 10),
    end: date(172800).slice(0, 10),
  }
  const first = windowAt(0, single, occurrence, single, allDay)
  const results = await Promise.all([send(first), send(first)])
  for (const response of results) expect(await response.json()).toEqual({ ok: true })
  const original = await status()
  expect(original.view.plans).toHaveLength(3)
  expect(original.view.plans).toContainEqual(
    expect.objectContaining({ start: allDay.start, end: allDay.end }),
  )
  expect((await send(windowAt(0, allDay, single, occurrence))).ok).toBe(true)
  expect(await status()).toEqual(original)
  expect((await send(windowAt(0))).status).toBe(409)
  const moved = { ...occurrence, updated: date(1), start: date(200) }
  const changed = windowAt(2, moved, { ...single, updated: date(1), end: date(1100) })
  expect((await send(changed)).ok).toBe(true)
  const updated = await status()
  expect(updated.view.plans).toMatchObject([{ end: date(1100) }, { start: moved.start }])
  expect((await send(windowAt(3, { ...occurrence, id: allDay.id }))).status).toBe(409)
  expect(await status()).toEqual(updated)
  const cancelled = windowAt(
    4,
    { status: 'cancelled', id: single.id },
    { status: 'cancelled', id: moved.id, instance: moved.instance },
  )
  expect((await send(cancelled)).ok).toBe(true)
  expect((await send(changed)).ok).toBe(true)
  expect((await send(windowAt(5, moved))).status).toBe(409)
  expect((await status()).view).toMatchObject({ plans: [], cancelled: 2 })
  expect((await send(windowAt(6))).ok).toBe(true)
  expect((await send(first)).ok).toBe(true)
  expect((await status()).view).toMatchObject({ plans: [], cancelled: 0 })
})

it('keeps the last complete view on equal-revision conflicts and lets cancellation win ties', async () => {
  const send = await connect()
  expect((await send(windowAt(0, single, occurrence))).ok).toBe(true)
  expect((await send(windowAt(1, occurrence, single))).ok).toBe(true)
  const accepted = await status()
  for (const conflict of [
    { ...single, start: date(180) },
    { ...single, end: date(1200) },
    { ...single, status: 'tentative' },
    { ...occurrence, id: '5'.repeat(64), start: date(200) },
    { ...occurrence, instance: '6'.repeat(64) },
  ]) {
    expect((await send(windowAt(2, conflict))).status).toBe(409)
    expect(await status()).toEqual(accepted)
  }
  const cancelled = { id: single.id, updated: single.updated, status: 'cancelled' }
  expect((await send(windowAt(3, cancelled))).ok).toBe(true)
  expect((await send(windowAt(4, single))).status).toBe(409)
  expect((await status()).view).toMatchObject({ plans: [], cancelled: 1 })
})

it('serializes disconnect with delivery and refuses restored or replaced grants', async () => {
  const send = await connect()
  const first = windowAt(0, single)
  const { payload } = archive
  const saved = await payload.kv.get(slot)
  if (!saved) throw new Error('Expected grant')
  await Promise.all([disconnect(), send(first)])
  expect(await payload.kv.has(slot)).toBe(false)
  expect((await send(first)).status).toBe(403)
  await payload.kv.set(slot, saved)
  expect(await status()).toEqual({ state: 'blocked' })
  expect((await send(first)).status).toBe(403)
  await disconnect()
  const fresh = await connect()
  expect((await send(first)).status).toBe(403)
  expect((await fresh(first)).ok).toBe(true)
})

it('checks the live grant after a lock wait', async () => {
  const send = await connect()
  let delivery: Promise<Response>
  await archive.payload.db.drizzle.transaction(async (gate) => {
    const { rows } = await gate.execute<{ revision: string }>(
      sql`SELECT data->>'revision' AS revision FROM payload_kv WHERE key=${slot} FOR UPDATE`,
    )
    delivery = send(windowAt(1, single))
    await expect
      .poll(
        async () =>
          (
            await gate.execute(
              sql`SELECT pid FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`,
            )
          ).rows.length,
      )
      .toBeGreaterThan(0)
    await revoke(rows[0]!.revision)
  })
  expect((await delivery!).status).toBe(403)
})
