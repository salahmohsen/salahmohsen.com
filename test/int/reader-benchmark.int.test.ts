import { finishTurn } from '../conversation.test-utils'
import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { getPayload, handleEndpoints } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { conversationEndpoints } from '@/modules/archive/collections/conversation/endpoints'
import type { Broker } from '@/modules/archive/collections/conversation/broker'
import { conversationPath, type Control } from '@/modules/archive/model/conversation'
import { plainTextToLexical } from '@/modules/archive/model/entry-text'
import { contentFingerprint } from '@/modules/archive/model/content-fingerprint'
import { cases, corpus } from '../reader-cases.test-utils'
import { rank, simulation } from '../reader-policy.test-utils'
import { score } from '../reader-score.test-utils'

const sample = corpus(120)
function passage(entryId: number) {
  const { body, event, written } = sample.notes[entryId - 1]!
  return { entryId, passage: body, occurredAt: event, writtenAt: written }
}

it('accepts an alternative, detects a reversed timeline, false claim and bad Unicode span separately', () => {
  const past = sample.id('kilnEarly')
  const later = sample.id('kilnAlso')
  const opened = [passage(later), passage(past)]
  const trace = { opened, reads: 2, clipped: 0 }
  const answer = `Cooling went from overnight to part of a day.\n\nPassages checked\nEntry ${past} · passage [0, 53) · recorded writing 2025-03-08 · context ≈ 2013\nEntry ${later} · passage [0, 43) · recorded writing 2021-10-01 · context 2021-10`
  const grade = (text: string) => score(sample, cases[0]!, 'en', { trace, answer: text })
  expect(grade(answer)).toMatchObject({ all: 1, event: 1, writing: 0, supported: 1, broken: 0 })
  expect(grade(answer.replace('overnight to part of a day', 'morning to overnight'))).toMatchObject(
    { unsupported: 1, broken: 0 },
  )
  expect(grade(answer.replace('53)', '54)'))).toMatchObject({ unsupported: 1, broken: 1 })
  expect(grade(answer.split('\n').slice(0, -1).join('\n'))).toMatchObject({
    all: 1,
    unsupported: 1,
    broken: 0,
  })
  opened[0]!.occurredAt = '2010-02-07'
  expect(grade(answer).event).toBe(0)
})

it('does not credit a missing opposing account or treat silence as evidence', () => {
  const dispute = cases.find((c) => c.counter === 'liftNo')!
  const blank = cases.find((c) => c.nearby?.includes('fare'))!
  const opened = [passage(sample.id('liftYes'))]
  const trace = { opened, reads: 1, clipped: 0 }
  const answer = 'I couldn’t find enough evidence to answer. Could we narrow the question?'
  const grade = () => score(sample, dispute, 'en', { trace, answer })
  expect(grade()).toMatchObject({ any: 1, all: 0, counter: 0, missed: 1 })
  opened.push(passage(sample.id('liftNo')))
  expect(grade()).toMatchObject({ all: 1, counter: 1 })
  expect(score(sample, blank, 'en', { trace, answer })).toMatchObject({ all: 0, abstain: 1 })
  const fare = sample.id('fare')
  const unsupported = `The fare doubled.\n\nPassages checked\nEntry ${fare} · passage [0, 38) · recorded writing unknown · context unknown`
  expect(score(sample, blank, 'en', { trace, answer: unsupported })).toMatchObject({
    abstain: 0,
    unsupported: 1,
    broken: 1,
  })
  opened.push(passage(fare))
  expect(score(sample, blank, 'en', { trace, answer: unsupported })).toMatchObject({
    unsupported: 1,
    broken: 0,
  })
})

it('distinguishes frequency, overlap, page order and dated extremes', () => {
  const hit = (entryId: number, count: number, occurredAt: string | null) => ({
    entryId,
    count,
    occurredAt,
    datePrecision: 'exact',
  })
  const pages = [
    { matches: [hit(1, 1, null), hit(2, 7, '2020'), hit(3, 1, '2015')], nextOffset: null },
    { matches: [hit(3, 1, '2015'), hit(4, 9, '2023')], nextOffset: null },
  ]
  expect(rank('first', pages).map((h) => h.entryId)).toEqual([1, 2, 3, 4])
  expect(rank('terms', pages).map((h) => h.entryId)).toEqual([3, 4, 2, 1])
  expect(rank('fusion', pages).map((h) => h.entryId)).toEqual([3, 2, 4, 1])
  expect(rank('events', pages).map((h) => h.entryId)).toEqual([3, 4, 2, 1])
})

async function dashboard(library: ReturnType<typeof corpus>) {
  const { default: config } = await import('@/payload.config')
  const payload = await getPayload({ config })
  const db = payload.db.drizzle
  const state = await db.execute(
    sql`SELECT current_database() AS name, (SELECT count(*) FROM entries) AS entries, (SELECT count(*) FROM users) AS owners`,
  )
  expect(state.rows).toEqual([
    { name: new URL(process.env.DATABASE_URL!).pathname.slice(1), entries: '0', owners: '0' },
  ])
  const rows = library.notes.map(({ body, event, written, precision }, index) => {
    const language = /\p{Script=Arabic}/u.test(body) ? 'ar-eg' : 'en'
    const title = 'Workshop'
    const kind = 'note'
    const fingerprint = contentFingerprint({
      title,
      kind,
      language,
      bodyText: body,
      occurredAt: event,
      datePrecision: precision,
    })
    return sql`(${index + 1},${title},${kind},${language},${body},${JSON.stringify(plainTextToLexical(body))}::jsonb,${event},${written},${precision},${fingerprint})`
  })
  await db.execute(
    sql`INSERT INTO entries(id,title,kind,language,body_text,body,occurred_at,written_at,date_precision,processing_content_fingerprint) VALUES ${sql.join(rows, sql`,`)}`,
  )
  const data = { email: randomUUID() + '@example.invalid', password: randomUUID() }
  const owner = (await payload.create({ collection: 'users', data, overrideAccess: true })).id
  const session = await payload.login({ collection: 'users', data })
  const instance = randomUUID()
  let infer: Broker['infer']
  const broker: Broker = {
    inspect: async (admission) => ({ ...admission, owner, binding: 'offline', instance }),
    infer: (...args) => infer(...args),
  }
  const settings = await config
  settings.endpoints.unshift(...conversationEndpoints(owner, broker))
  const origin = process.env.SERVER_URL ?? 'http://localhost'
  const cookie = settings.cookiePrefix + '-token=' + session.token
  function send(body: Control) {
    const request = new Request(origin + '/api' + conversationPath, {
      method: 'POST',
      headers: { cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return handleEndpoints({ config: settings, request })
  }
  async function post(body: Control) {
    const response = await finishTurn(send(body), send)
    expect(response.status).toBe(200)
    return response.json()
  }
  await post({ action: 'grant', environment: 'dashboard', scope: 'writing' })
  return {
    ask(question: string, policy: Broker['infer']) {
      infer = policy
      return post({ action: 'ask', question }) as Promise<{ answer: string }>
    },
    disconnect: () => post({ action: 'disconnect', environment: 'dashboard' }),
  }
}

const size = process.env.READER_BENCH
if (size)
  describe('offline dashboard', () => {
    if (
      !['120', '500'].includes(size) ||
      !/^\/brain_bench_\w+$/.test(new URL(process.env.DATABASE_URL!).pathname)
    )
      throw new Error('Use 120 or 500 with a fresh local brain_bench_ database')
    const library = corpus(Number(size))
    let reader: Awaited<ReturnType<typeof dashboard>>
    beforeAll(async () => {
      reader = await dashboard(library)
    })
    afterAll(async () => {
      await reader?.disconnect()
    })
    for (const lang of ['en', 'ar'] as const) {
      for (const policy of ['first', 'terms', 'fusion', 'events', 'supplied'] as const) {
        describe(lang + ' ' + policy, () => {
          const totals: Record<string, number> = {}
          it.each(cases)('question %$', async (item) => {
            const [question, subject, detail, proposal] = item[lang]
            const [, other, translation] = item[lang === 'ar' ? 'en' : 'ar']
            const plan =
              policy === 'supplied'
                ? (item.nearby ?? item.sides.map((side) => side[0]!)).map(library.id)
                : policy
            const cues = [subject, detail, other, translation]
            const { infer, trace } = simulation(plan, cues, proposal)
            const start = performance.now()
            const { answer } = await reader.ask(question, infer)
            const ms = performance.now() - start
            const result = score(library, item, lang, { trace, answer })
            expect(result.broken).toBe(0)
            const searches = Array.isArray(plan) ? 0 : cues.length
            const matches = library.notes.filter(({ body }) =>
              cues.some((cue) => body.toLowerCase().includes(cue.toLowerCase())),
            )
            const opens = Array.isArray(plan)
              ? plan.length
              : Math.min(15 - searches, matches.length)
            expect(result.reads).toBe(searches + opens)
            expect(result.opens).toBe(opens)
            if (policy === 'supplied') expect(result.covered).toBe(item.sides.length)
            for (const [key, value] of Object.entries({ ...result, ms }))
              totals[key] = (totals[key] ?? 0) + value
            if (item.sides.length && !result.all)
              console.info('Incomplete', lang, policy, subject, result.covered, item.sides.length)
          })
          afterAll(() =>
            console.info(
              'Totals',
              JSON.stringify({ size, lang, policy, ...totals, ms: Math.round(totals.ms!) }),
            ),
          )
        })
      }
    }
  })
