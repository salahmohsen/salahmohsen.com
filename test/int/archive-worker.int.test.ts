import { createHmac, randomBytes } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { afterEach, expect, it, vi } from 'vitest'
import { archiveMcp } from '../archive-mcp.test-utils'
import { invitationFixture } from '../invitation.test-utils'
import { voyageNetwork } from '../voyage.test-utils'

vi.hoisted(() => {
  process.env.ARCHIVE_WORKER_KEY = 'ab'.repeat(32)
  process.env.VOYAGE_API_KEY = 'pa-synthetic'
  delete process.env.VOYAGE_BASE_URL
})

const voyage = voyageNetwork()
const operator = archiveMcp()
const { archive, post } = invitationFixture()
const control = (action: string, extra = {}) => post({ action, ...extra }, '/archive/worker')
const permissions = { astra: true, voyage: true }
const signed = (input: object, key = 'ab'.repeat(32)) => {
  const message = JSON.stringify({ ...input, time: Date.now() })
  return { message, signature: createHmac('sha256', key).update(message).digest('hex') }
}
const path = '/archive/worker/run'
const run = (input: object) => post(signed(input), path, '')
const next = async () => {
  const result = await run({ action: 'next' })
  expect(result.status).toBe(200)
  return result.json()
}
const finish = (ticket: string, output: object) => run({ action: 'finish', ticket, output })
const empty = { claimsToCreate: [], mentionsToCreate: [], connectionsToCreate: [] }
const claim = (verbatimExcerpt: string, label: string) => ({
  ...empty,
  claimsToCreate: [
    {
      tempKey: 'a',
      kind: 'observation',
      language: 'en',
      statement: label + archive.tag,
      englishPivot: 'Timing varies',
    },
  ],
  mentionsToCreate: [
    { claim: { tempKey: 'a' }, verbatimExcerpt, voiceType: 'self', stance: 'assert' },
  ],
})
const slot = 'archive:worker'
afterEach(async () => {
  await archive.payload.kv.delete(slot)
})

it('isolates the owner, chat and worker and takes one baseline even across pauses', async () => {
  await archive.entry('Old baseline.')
  const input = { action: 'next' }
  expect((await run(input)).status).toBe(403)
  const agent = 'agents API-Key ' + archive.agentKey
  expect(
    (await post({ action: 'activate', ...permissions }, '/archive/worker', agent)).status,
  ).toBe(403)
  expect((await control('activate', { astra: true, voyage: false })).status).toBe(200)
  await archive.entry('Dream secret.', { kind: 'dream' })
  const person = await archive.make('people', { name: archive.tag })
  await archive.entry('unused', {
    kind: 'correspondence',
    correspondence: {
      messages: [
        { direction: 'inbound', from: person.id, body: 'Fresh line from them.' },
        { direction: 'outbound', body: 'Fresh line from me.' },
      ],
    },
  })
  await archive.entry('> Fresh quoted line.')
  const excluded = await archive.entry('Fresh excluded line.')
  const fresh = await archive.entry('Fresh line.')
  expect((await control('activate', permissions)).status).toBe(409)
  expect((await run(input)).status).toBe(403)
  expect((await control('resume', { ...permissions, exclude: [excluded.id] })).status).toBe(200)
  for (const auth of [agent, undefined]) {
    expect((await post(signed(input), path, auth)).status).toBe(403)
  }
  expect((await post(signed(input, randomBytes(32).toString('hex')), path, '')).status).toBe(403)
  expect((await run({ action: 'pause' })).status).toBe(400)
  const request = signed(input)
  const leased = await (await post(request, path, '')).json()
  expect((await post(request, path, '')).status).toBe(409)
  expect(leased.focus.id).toBe(fresh.id)
  expect(JSON.stringify(leased)).not.toMatch(/Dream secret|from them|from me|excluded|quoted/u)
  expect(await next()).toEqual({ idle: true })
  expect((await control('pause')).status).toBe(200)
  expect((await finish(leased.ticket, empty)).status).toBe(403)
  await control('resume', permissions)
  expect((await finish(leased.ticket, empty)).status).toBe(409)
  const recovery = await next()
  expect(recovery.focus.id).toBe(fresh.id)
  expect((await finish(recovery.ticket, empty)).status).toBe(200)
  expect((await finish(recovery.ticket, empty)).status).toBe(409)
  expect(await next()).toEqual({ idle: true })
  expect(voyage.requests).toHaveLength(0)
})

it('rechecks edits, lease expiry and deletion before sending any documents', async () => {
  await control('activate', permissions)
  const entry = await archive.entry('Before.')
  const first = await next()
  await archive.rewrite(entry.id, 'After.')
  expect((await finish(first.ticket, claim('Before.', 'Stale'))).status).toBe(409)
  const second = await next()
  expect(second.focus.body).toBe('After.')
  await archive.payload.db.drizzle.execute(
    sql`UPDATE payload_kv SET data=jsonb_set(data,'{lease,expires}','0') WHERE key=${slot}`,
  )
  const third = await next()
  expect(third.ticket).not.toBe(second.ticket)
  expect((await finish(second.ticket, empty)).status).toBe(409)
  await archive.trash(entry.id)
  expect((await finish(third.ticket, claim('After.', 'Removed'))).status).toBe(409)
  expect(await next()).toEqual({ idle: true })
  expect(voyage.requests).toHaveLength(0)
})

it('retries a failed document once per lease, then commits grounded graph, scoring and Suggested review atomically', async () => {
  await control('activate', permissions)
  const before = 'The bell always ends the scene.'
  const after = 'The bell sometimes opens a scene.'
  const prior = await archive.entry(before, { occurredAt: '2025-01-01' })
  const batch = claim(before, 'End signal ')
  voyage.statuses.push({ status: 503 })
  const first = await next()
  expect((await finish(first.ticket, batch)).status).toBe(409)
  expect((await finish(first.ticket, batch)).status).toBe(409)
  expect(voyage.requests).toHaveLength(1)
  expect((await finish((await next()).ticket, batch)).status).toBe(200)
  expect(voyage.requests[1]?.body).toMatchObject({
    input_type: 'document',
    input: ['End signal ' + archive.tag + '\nTiming varies'],
  })
  const fresh = await archive.entry(after, { occurredAt: '2025-05-01' })
  const job = await next()
  expect(job.focus.id).toBe(fresh.id)
  const target = job.claims.find(
    (c: { statement: string }) => c.statement === 'End signal ' + archive.tag,
  )
  const output = {
    ...claim(after, 'Opening signal '),
    connectionsToCreate: [
      {
        type: 'tension',
        source: { tempKey: 'a' },
        target: { claimId: target.id },
        rationale: 'Opening contradicts always ending.',
        qualification: 'Only for the same performance.',
      },
    ],
    offer: {
      title: archive.tag,
      reading: 'Scene boundary',
      alternative: 'Timing',
      whyNow: 'Two cues',
      objection: 'Different rooms',
      gap: 'No score',
      overturn: 'Same timing',
      question: 'Which scene?',
      chronology: 'contrast',
      evidence: [before, after].map((excerpt, i) => ({
        entryId: i ? fresh.id : prior.id,
        start: 0,
        end: excerpt.length,
        excerpt,
        role: 'support',
        stance: 'assert',
      })),
    },
  }
  expect((await finish(job.ticket, output)).status).toBe(200)
  expect((await finish(job.ticket, output)).status).toBe(409)
  expect(await next()).toEqual({ idle: true })
  const { items } = await (await post({ action: 'list' })).json()
  const item = items.find((d: { title: string }) => d.title === archive.tag)
  expect(item).toMatchObject({ status: 'suggested', stale: false })
  expect(
    await archive.count('creative-seeds', { workingQuestion: { contains: archive.tag } }),
  ).toBe(1)
  expect(await archive.count('connections', { targetClaim: { equals: target.id } })).toBe(1)
  await post({ action: 'delete', id: item.id, revision: item.revision, confirmDelete: true })
  const seeds = async () =>
    (
      await archive.payload.find({
        collection: 'creative-seeds',
        where: { workingQuestion: { contains: archive.tag } },
        depth: 0,
        overrideAccess: true,
      })
    ).docs
  const original = await seeds()
  const line = 'Birds dance.'
  await archive.entry(line)
  expect((await finish((await next()).ticket, claim(line, 'Flight '))).status).toBe(200)
  expect(await seeds()).toEqual(original)
  await archive.rewrite(fresh.id, 'Correction.')
  const changed = await next()
  expect(changed.focus.body).toBe('Correction.')
  expect((await finish(changed.ticket, claim('Correction.', 'Correction.'))).status).toBe(409)
  expect(voyage.requests).toHaveLength(4)
})

it('rejects invalid or copied evidence and holds exhausted work without starving later writing', async () => {
  await control('activate', permissions)
  expect(await next()).toEqual({ idle: true })
  const text = 'Two sentences. A private detail.'
  await archive.entry(text)
  const later = await archive.entry('Later.')
  const batch = claim('A private detail.', 'Timing ')
  const copied = {
    ...batch,
    claimsToCreate: batch.claimsToCreate.map((c) => ({
      ...c,
      englishPivot: 'Potentially A private detail.',
    })),
  }
  for (const attempt of [
    claim('Missing.', 'Invented '),
    copied,
    { ...batch, lifeEventsToPropose: [] },
  ]) {
    expect((await finish((await next()).ticket, attempt)).status).toBe(409)
  }
  expect((await (await control('status')).json()).held).toBe(1)
  expect((await next()).focus.id).toBe(later.id)
  expect(voyage.requests).toHaveLength(0)
})

const priorDay = sql`UPDATE payload_kv SET data=jsonb_set(data,'{day}','"2000-01-01"') WHERE key=${slot}`

it.each([false, true])(
  'waits for manual scoring before taking row locks and rechecks the day (rollover %s)',
  async (rollover) => {
    await control('activate', permissions)
    const text = 'A light switches on.'
    const { id } = await archive.entry(text)
    const job = await next()
    const operations: Promise<unknown>[] = []
    try {
      await archive.payload.db.drizzle.transaction(async (gate) => {
        await gate.execute(sql`LOCK TABLE creative_seeds IN EXCLUSIVE MODE`)
        operations.push(operator.callTool('score_creative_seeds'))
        const waiting = async (blocker?: number) => {
          const { rows } = await gate.execute<{ pid: number }>(
            sql`SELECT pid FROM pg_locks WHERE NOT granted
          AND coalesce(${blocker ?? null}::int, pg_backend_pid()) = ANY(pg_blocking_pids(pid))`,
          )
          return rows[0]?.pid
        }
        await expect.poll(() => waiting()).toBeDefined()
        const scorer = await waiting()
        operations.push(finish(job.ticket, claim(text, 'Illumination ')))
        await expect.poll(() => waiting(scorer)).toBeDefined()
        const available = await gate.execute(
          sql`SELECT id FROM entries WHERE id=${id} FOR UPDATE SKIP LOCKED`,
        )
        expect(available.rows).toHaveLength(1)
        expect(voyage.requests).toHaveLength(0)
        if (rollover) await gate.execute(priorDay)
      })
    } finally {
      await Promise.all(operations)
    }
    expect(await Promise.all(operations)).toMatchObject([
      { isError: false },
      { status: rollover ? 409 : 200 },
    ])
    expect(voyage.requests).toHaveLength(rollover ? 0 : 1)
  },
)

it('reserves a bounded daily budget across pause and resume, retaining pending edits', async () => {
  const baseline = await archive.entry('Yesterday.')
  await control('activate', permissions)
  await archive.rewrite(baseline.id, 'Today.')
  await archive.payload.db.drizzle.execute(
    sql`UPDATE payload_kv SET data=jsonb_set(data,'{used}','8') WHERE key=${slot}`,
  )
  await control('pause')
  await control('resume', permissions)
  expect(await next()).toEqual({ idle: true })
  await archive.payload.db.drizzle.execute(priorDay)
  const old = await next()
  expect(await next()).toEqual({ idle: true })
  await archive.payload.db.drizzle.execute(priorDay)
  expect((await finish(old.ticket, empty)).status).toBe(409)
  const job = await next()
  expect((await finish(old.ticket, empty)).status).toBe(409)
  expect(await next()).toEqual({ idle: true })
  expect(job.focus.body).toBe('Today.')
  expect((await finish(job.ticket, empty)).status).toBe(200)
  await archive.rewrite(baseline.id, 'Yesterday.')
  expect(await next()).toEqual({ idle: true })
  expect(voyage.requests).toHaveLength(0)
})
