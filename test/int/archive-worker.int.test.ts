import { finishTurn } from '../conversation.test-utils'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { handleEndpoints } from 'payload'
import { afterEach, expect, it, vi } from 'vitest'
import { conversationEndpoints } from '@/modules/archive/collections/conversation/endpoints'
import { conversationPath } from '@/modules/archive/model/conversation'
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
const fixture = invitationFixture()
const { archive, post } = fixture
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
const expire = sql`UPDATE payload_kv SET data=jsonb_set(data,'{lease,expires}','0') WHERE key=${slot}`
const processingPath = '/archive/worker/entry'
const origin = process.env.SERVER_URL ?? 'http://localhost'
const ownerPost = (endpoint: string, body: object, source = origin) => {
  const cookie = archive.sanitized.cookiePrefix + '-token=' + fixture.owner.replace(/^JWT /u, '')
  return handleEndpoints({
    config: archive.sanitized,
    request: new Request(origin + '/api' + endpoint, {
      method: 'POST',
      headers: { cookie, origin: source, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })
}
const revision = async (id: number) => {
  const { updatedAt } = await archive.payload.findByID({
    collection: 'entries',
    id,
    overrideAccess: true,
    depth: 0,
  })
  return { id, updatedAt }
}
const processing = async (input: Awaited<ReturnType<typeof revision>>) => {
  const response = await ownerPost(processingPath, input)
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  return response.json()
}
afterEach(async () => {
  await archive.payload.kv.delete(slot)
})

it('reports only the saved revision to the owner, including a commit with no claims', async () => {
  const { id } = await archive.entry('النور اتغيّر.')
  const before = await revision(id)
  for (const auth of [
    '',
    fixture.owner,
    'agents API-Key ' + archive.agentKey,
    'agents API-Key ' + operator.agentKey,
  ])
    expect((await post(before, processingPath, auth)).status).toBe(403)
  expect((await ownerPost(processingPath, before, 'https://elsewhere.invalid')).status).toBe(403)
  expect(await processing(before)).toEqual({ status: 'unknown' })
  expect(await archive.payload.kv.get(slot)).toBeFalsy()
  await control('activate', permissions)
  expect(await processing(before)).toEqual({ status: 'excluded' })
  await archive.rewrite(id, 'The light changed.')
  expect(await processing(before)).toEqual({ status: 'unknown' })
  const current = await revision(id)
  expect(await processing(current)).toEqual({ status: 'eligible' })
  const job = await next()
  const reserved = await archive.payload.kv.get(slot)
  expect(await processing(current)).toEqual({ status: 'reserved' })
  expect(await archive.payload.kv.get(slot)).toEqual(reserved)
  expect((await finish(job.ticket, empty)).status).toBe(200)
  expect(await processing(current)).toEqual({ status: 'complete' })
  expect(await archive.count('mentions', { entry: { equals: id } })).toBe(0)
  await archive.rewrite(id, 'The light changed again.')
  expect(await processing(current)).toEqual({ status: 'unknown' })
  expect(await processing(await revision(id))).toEqual({ status: 'eligible' })
  expect(voyage.requests).toHaveLength(0)
})

it('applies content exclusions without a baseline and withholds stale markers', async () => {
  const dream = await archive.entry('حلم تجريبي.', { kind: 'dream' })
  const large = await archive.entry('ض'.repeat(8001))
  const quote = await archive.entry('> A quotation.')
  for (const { id } of [dream, large, quote])
    expect(await processing(await revision(id))).toEqual({ status: 'excluded' })
  await control('activate', permissions)
  const { id } = await archive.entry('Imported.')
  const saved = await revision(id)
  await archive.payload.db.drizzle.execute(sql`UPDATE entries
    SET processing_import_ref=${randomUUID()} WHERE id=${id}`)
  expect(await processing(saved)).toEqual({ status: 'excluded' })
  await archive.payload.db.drizzle.execute(sql`UPDATE entries
    SET processing_last_extracted_fingerprint=processing_content_fingerprint WHERE id=${id}`)
  expect(await processing(saved)).toEqual({ status: 'unknown' })
  await archive.payload.db.drizzle.execute(sql`UPDATE entries
    SET processing_last_extracted_at=now(),processing_extraction_version='archive-v2',
        body_text='Changed.' WHERE id=${id}`)
  expect(await processing(saved)).toEqual({ status: 'unknown' })
  await archive.trash(id)
  expect(await processing(saved)).toEqual({ status: 'unknown' })
})

it('distinguishes a valid last reservation from a hold and never guesses failure', async () => {
  await control('activate', permissions)
  const { id } = await archive.entry('محاولة تانية.')
  const saved = await revision(id)
  await next()
  await archive.payload.db.drizzle.execute(expire)
  expect(await processing(saved)).toEqual({ status: 'attempted' })
  expect((await finish((await next()).ticket, {})).status).toBe(409)
  expect(await processing(saved)).toEqual({ status: 'attempted' })
  await next()
  expect(await processing(saved)).toEqual({ status: 'reserved' })
  await control('pause')
  expect(await processing(saved)).toEqual({ status: 'held' })
  await archive.rewrite(id, 'A different version.')
  expect(await processing(await revision(id))).toEqual({ status: 'paused' })
  await control('resume', { ...permissions, exclude: [id] })
  expect(await processing(await revision(id))).toEqual({ status: 'excluded' })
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
  const dream = await archive.entry('Dream secret.', { kind: 'dream' })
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
  const quote = await archive.entry('> Fresh quoted line.')
  const excluded = await archive.entry('Fresh excluded line.')
  const fresh = await archive.entry('Fresh line.')
  expect((await control('activate', permissions)).status).toBe(409)
  expect((await run(input)).status).toBe(403)
  expect((await control('resume', { ...permissions, exclude: [excluded.id] })).status).toBe(200)
  for (const entry of [dream, quote, excluded])
    expect(await processing(await revision(entry.id))).toEqual({ status: 'excluded' })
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
  expect(await processing(await revision(entry.id))).toEqual({ status: 'unknown' })
  expect((await finish(first.ticket, claim('Before.', 'Stale'))).status).toBe(409)
  const second = await next()
  expect(second.focus.body).toBe('After.')
  await archive.payload.db.drizzle.execute(expire)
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

const dashboard = () => {
  const instance = randomUUID()
  const endpoints = conversationEndpoints(fixture.userId, {
    inspect: async (admission) => ({
      ...admission,
      owner: fixture.userId,
      binding: 'desk',
      instance,
    }),
    infer: async () => ({ answer: 'Available' }),
  })
  archive.sanitized.endpoints.unshift(...endpoints)
  const request = (body: object) => ownerPost(conversationPath, body)
  const environment = 'dashboard'
  return {
    grant: () => request({ action: 'grant', environment, scope: 'writing' }),
    ask: () => finishTurn(request({ action: 'ask', question: 'Available?' }), request),
    close: async () => {
      const response = await request({ action: 'disconnect', environment })
      archive.sanitized.endpoints.splice(0, endpoints.length)
      expect(response.status).toBe(200)
    },
  }
}

async function duringEmbedding(ticket: string, output: object, interrupt: () => Promise<void>) {
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const started = new Promise<void>((resolve) => {
    voyage.hold = () => {
      resolve()
      return held
    }
  })
  const saving = finish(ticket, output)
  try {
    await Promise.race([started, saving])
    expect(voyage.requests).toHaveLength(1)
    expect(await (await control('status')).json()).toMatchObject({ active: true, used: 1 })
    const { rows } = await archive.payload.db.drizzle.execute(sql`
      SELECT pg_try_advisory_xact_lock(hashtext('archive.discoveries')) AS available,
        EXISTS(SELECT 1 FROM payload_kv WHERE key=${slot} FOR UPDATE SKIP LOCKED) AS unlocked,
        EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
          AND state='idle in transaction') AS parked`)
    expect(rows).toEqual([{ available: true, unlocked: true, parked: false }])
    await interrupt()
  } finally {
    release()
    await saving
    voyage.hold = undefined
  }
  expect(voyage.requests).toHaveLength(1)
  return saving
}

const progress = async (id: number) =>
  (
    await archive.payload.db.drizzle.execute(sql`
    SELECT data->'done' AS done, data->'attempts' AS attempts, data->'used' AS used,
      (SELECT processing_last_extracted_fingerprint FROM entries WHERE id=${id}) AS extracted,
      (SELECT count(*) FROM claims) AS claims, (SELECT count(*) FROM mentions) AS mentions,
      (SELECT count(*) FROM connections) AS connections, (SELECT count(*) FROM discoveries) AS suggestions,
      (SELECT count(*) FROM creative_seeds) AS seeds
    FROM payload_kv WHERE key=${slot}`)
  ).rows[0]

const holdReservationAck = () =>
  new Promise<() => void>((held) => {
    archive.payload.db.pool.once('acquire', ({ connection }) => {
      function inserted({ text }: { text: string }) {
        if (!text.startsWith('INSERT ')) return
        connection.off('commandComplete', inserted)
        connection.once('readyForQuery', () => {
          connection.stream.pause()
          held(() => connection.stream.resume())
        })
      }
      connection.on('commandComplete', inserted)
    })
  })

it.each([false, true])(
  'sends nothing when pause wins after ticket rotation (resume %s)',
  async (resume) => {
    await control('activate', permissions)
    const text = 'A door closes.'
    const { id } = await archive.entry(text)
    const { ticket } = await next()
    const before = await progress(id)
    const waiting = holdReservationAck()
    const output = claim(text, 'Departure ')
    const saving = finish(ticket, output)
    const release = await waiting
    try {
      expect((await control('pause')).status).toBe(200)
      if (resume) expect((await control('resume', permissions)).status).toBe(200)
    } finally {
      release()
    }
    expect((await saving).status).toBe(409)
    expect(await progress(id)).toEqual(before)
    expect((await finish(ticket, output)).ok).toBe(false)
    expect(voyage.requests).toHaveLength(0)
  },
)

it('initiates the request before PostgreSQL acknowledges the dispatch transaction', async () => {
  await control('activate', permissions)
  const text = 'A curtain rises.'
  await archive.entry(text)
  const { ticket } = await next()
  const waiting = holdReservationAck()
  const saving = finish(ticket, claim(text, 'Overture '))
  const release = await waiting
  const sentAtCommit = new Promise<number>((resolve) => {
    archive.payload.db.pool.once('acquire', ({ connection }) => {
      function committed({ text }: { text: string }) {
        if (text !== 'COMMIT') return
        connection.off('commandComplete', committed)
        resolve(voyage.requests.length)
      }
      connection.on('commandComplete', committed)
    })
  })
  release()
  expect((await saving).status).toBe(200)
  expect(await sentAtCommit).toBe(1)
  expect(voyage.requests).toHaveLength(1)
})

it('keeps the ticket spent if the dispatch connection fails after handoff', async () => {
  await control('activate', permissions)
  const text = 'A bell rings.'
  const { id } = await archive.entry(text)
  const { ticket } = await next()
  const before = await progress(id)
  const output = claim(text, 'Signal ')
  const waiting = holdReservationAck()
  const saving = finish(ticket, output)
  const release = await waiting
  archive.payload.db.pool.once('acquire', (client) => {
    voyage.hold = () => client.end()
  })
  release()
  expect((await saving).status).toBe(409)
  expect((await finish(ticket, output)).status).toBe(409)
  expect(await progress(id)).toEqual(before)
  expect(voyage.requests).toHaveLength(1)
})

it('allows writing chat, edits and pause during a held embedding', async () => {
  const chat = dashboard()
  try {
    expect((await chat.grant()).status).toBe(200)
    await archive.entry('Red kite.', { kind: 'note' })
    await control('activate', permissions)
    const text = 'Night falls.'
    const { id } = await archive.entry(text)
    const job = await next()
    expect(job.focus.id).toBe(id)
    expect((await chat.ask()).status).toBe(200)
    const before = await progress(id)
    const result = await duringEmbedding(job.ticket, claim(text, 'Dusk '), async () => {
      const [answer, edit, paused] = await Promise.all([
        chat.ask(),
        archive.rewrite(id, 'New wording.'),
        control('pause'),
      ])
      expect(await answer.json()).toMatchObject({ answer: 'Available' })
      expect(edit.id).toBe(id)
      expect(await paused.json()).toMatchObject({ active: false, used: 1 })
    })
    expect(result.status).toBe(409)
    expect(await progress(id)).toEqual(before)
    expect((await chat.ask()).status).toBe(200)
  } finally {
    await chat.close()
  }
})

it.each([
  ['pause', () => control('pause')],
  [
    'pause and resume',
    async () => {
      expect((await control('pause')).status).toBe(200)
      expect((await control('resume', permissions)).status).toBe(200)
    },
  ],
  ['edit', (id: number) => archive.rewrite(id, 'Changed.')],
  ['deletion', (id: number) => archive.trash(id)],
  ['expiry', () => archive.payload.db.drizzle.execute(expire)],
  ['UTC rollover', () => archive.payload.db.drizzle.execute(priorDay)],
] as const)(
  'discards a document response after %s without refunding the attempt',
  async (_, interrupt) => {
    await control('activate', permissions)
    const text = 'Night falls.'
    const { id } = await archive.entry(text)
    const { ticket } = await next()
    const before = await progress(id)
    expect(before).toMatchObject({ used: 1, extracted: null })
    const output = claim(text, 'Sunset ')
    const response = await duringEmbedding(ticket, output, async () => {
      await interrupt(id)
    })
    expect(response.status).toBe(409)
    expect(await progress(id)).toEqual(before)
    expect((await finish(ticket, output)).ok).toBe(false)
    expect(voyage.requests).toHaveLength(1)
  },
)

it('rejects a context revision even when its original wording returns', async () => {
  const original = 'The lighthouse was lit.'
  const context = await archive.entry(original)
  await control('activate', permissions)
  const text = 'The lighthouse went dark.'
  const { id } = await archive.entry(text)
  const job = await next()
  expect(job.context).toContainEqual(expect.objectContaining({ id: context.id }))
  const before = await progress(id)
  const response = await duringEmbedding(job.ticket, claim(text, 'Beacon '), async () => {
    await archive.rewrite(context.id, 'A correction.')
    await archive.rewrite(context.id, original)
    expect(await processing(await revision(id))).toEqual({ status: 'unknown' })
  })
  expect(response.status).toBe(409)
  expect(await progress(id)).toEqual(before)
})

it('preserves the replacement lease when a superseded response arrives', async () => {
  await control('activate', permissions)
  const text = 'Clouds gather.'
  const { id } = await archive.entry(text)
  const { ticket } = await next()
  let replacement!: string
  const result = await duringEmbedding(ticket, claim(text, 'Forecast '), async () => {
    await archive.payload.db.drizzle.execute(expire)
    replacement = (await next()).ticket
    expect(replacement).not.toBe(ticket)
  })
  expect(result.status).toBe(409)
  expect(await progress(id)).toMatchObject({ used: 2, extracted: null })
  expect((await finish(replacement, empty)).status).toBe(200)
})

it('spends one ticket once across overlapping and repeated deliveries', async () => {
  await control('activate', permissions)
  const text = 'Chimes sound.'
  const { id, fingerprint } = await archive.entry(text)
  const { ticket } = await next()
  const output = claim(text, 'One cue ')
  const result = await duringEmbedding(ticket, output, async () => {
    expect((await finish(ticket, output)).status).toBe(409)
    expect(await next()).toEqual({ idle: true })
  })
  expect(result.status).toBe(200)
  expect((await finish(ticket, output)).status).toBe(409)
  expect(await progress(id)).toMatchObject({
    used: 1,
    extracted: fingerprint,
    done: { [id]: [fingerprint] },
  })
  expect(await archive.count('mentions', { entry: { equals: id } })).toBe(1)
  expect(voyage.requests).toHaveLength(1)
})

it('charges an unreadable response and withholds dispatch after consent changes', async () => {
  await control('activate', permissions)
  const text = 'The engine stopped.'
  const { id } = await archive.entry(text)
  const output = claim(text, 'Silence ')
  const { ticket } = await next()
  const before = await progress(id)
  voyage.brokenBodies = 1
  expect((await finish(ticket, output)).status).toBe(409)
  expect((await finish(ticket, output)).status).toBe(409)
  expect(await progress(id)).toEqual(before)
  const retry = await next()
  expect((await control('resume', { astra: true, voyage: false })).status).toBe(200)
  expect((await finish(retry.ticket, output)).status).toBe(403)
  expect(await progress(id)).toMatchObject({ used: 2, extracted: null })
  expect(voyage.requests).toHaveLength(1)
})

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
  expect(await processing(await revision(baseline.id))).toEqual({ status: 'limit' })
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
