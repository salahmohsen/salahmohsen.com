import { randomUUID } from 'node:crypto'
import type { Payload } from 'payload'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { archiveMcp } from '../archive-mcp.test-utils'
import { plainTextToLexical } from '@/modules/archive/model/entry-text'
import { timelineBundleSchema, timelinePlan } from '@/modules/archive/model/timeline-bundle'
import { runImport } from '@/modules/archive/server/archive-import'

const key = randomUUID().replaceAll('-', '')
const day = '1901-01-01'
const writtenAt = day + 'T12:00:00.000Z'
const letters = Array.from({ length: 13 }, (_, index) => ({
  title: 'Synthetic letter',
  bodyMarkdown: `Message ${index}`,
  kind: 'correspondence',
  language: 'en',
  datePrecision: 'exact',
  occurredAt: day,
  writtenAt,
  importRef: `gmail:msg:${key}${index}`,
  subjectPeopleNames: [],
  correspondence: {
    sender: 'Owner',
    recipient: '',
    direction: 'outbound',
    threadRef: `gmail:thread:${key}${index < 8 ? 0 : index < 12 ? 1 : 2}`,
  },
}))
const cited = [0, 7, 8, 11].map((index) => letters[index]!)
const events = cited.map((letter, index) => ({
  title: `Event ${index}`,
  importRef: `event:${key}${index}`,
  occurredAt: day,
  datePrecision: 'exact',
  status: 'confirmed',
  sourceEntryImportRefs: [letter.importRef],
}))
const bundlePlan = (entries: typeof letters, lifeEvents: typeof events = []) =>
  timelinePlan(
    timelineBundleSchema.parse({
      version: 1,
      generatedAt: writtenAt,
      chapters: [],
      entries,
      lifeEvents,
    }),
  )
const plan = bundlePlan(letters, events)
const first = letters[0]!
const options = { overrideAccess: true, depth: 0 } as const
const refs = [...plan.retiredEntryRefs, ...plan.entries.map(({ importRef }) => importRef)]
const where = { 'processing.importRef': { in: refs } }

describe('legacy correspondence retirement', () => {
  const archive = archiveMcp()
  let payload: Payload
  beforeAll(async () => {
    payload = archive.payload
  })

  afterEach(async () => {
    await payload.delete({
      collection: 'life-events',
      where: { importRef: { contains: key } },
      ...options,
    })
    await payload.delete({ collection: 'entries', where, trash: true, ...options })
  })

  const seed = (letter: typeof first, importRef = letter.importRef) =>
    payload.create({
      collection: 'entries',
      data: {
        kind: 'correspondence',
        title: letter.title,
        processing: { importRef },
        correspondence: {
          channel: 'email',
          threadRef: letter.correspondence.threadRef,
          messages: [
            {
              direction: 'outbound',
              sentAt: writtenAt,
              body: letter.bodyMarkdown,
              externalId: letter.importRef,
            },
          ],
        },
      },
      ...options,
    })
  const entries = async () =>
    (
      await payload.find({
        collection: 'entries',
        where,
        pagination: false,
        trash: true,
        sort: 'id',
        ...options,
      })
    ).docs

  const refuses = async (reason: string, input = plan) => {
    const before = await entries()
    for (const apply of [false, true]) {
      await expect(runImport(payload, input, apply)).rejects.toThrow(reason)
      expect(await entries()).toEqual(before)
    }
  }

  it.each([
    [first.importRef, 'legacy correspondence'],
    [first.correspondence.threadRef, 'different kind'],
  ])('protects an unrelated diary at %s', async (importRef, reason) => {
    await payload.create({
      collection: 'entries',
      data: {
        kind: 'diary',
        title: 'Unrelated',
        body: plainTextToLexical('Keep') as never,
        processing: { importRef },
      },
      ...options,
    })
    await refuses(reason)
  })

  it('protects a different message in the same thread at a retired importRef', async () => {
    await seed(letters[1]!, first.importRef)
    await refuses('legacy correspondence')
  })

  it('protects a legacy message belonging to another thread', async () => {
    await seed({ ...first, correspondence: letters[8]!.correspondence })
    await refuses('legacy correspondence')
  })

  const correctMessage = async (id: number, change: Record<string, unknown>) => {
    const entry = (await entries()).find((row) => row.id === id)!
    const message = entry.correspondence!.messages[0]!
    await payload.update({
      collection: 'entries',
      id,
      ...options,
      data: { correspondence: { messages: [{ ...message, ...change }] } },
    })
  }

  it.each(['body', 'line breaks', 'time', 'direction', 'sender'])(
    'protects a corrected legacy %s and its citation',
    async (field) => {
      const name = `Sender ${field} ${archive.tag}`
      const sender = await archive.make('people', { name })
      const other = await archive.make('people', { name: `Other ${archive.tag}` })
      const letter = {
        ...first,
        bodyMarkdown: 'First\n\nLast',
        correspondence: { ...first.correspondence, direction: 'inbound', sender: name },
      }
      const predecessor = await seed({ ...letter, bodyMarkdown: 'First\nLast' })
      const changes: Record<string, object> = {
        body: { body: 'Correction' },
        'line breaks': { body: 'First\n\n\nLast' },
        time: { sentAt: day + 'T12:01:00.000Z' },
        direction: { direction: 'outbound', from: null },
        sender: { from: other.id },
      }
      await correctMessage(predecessor.id, {
        direction: 'inbound',
        from: sender.id,
        ...changes[field],
      })
      const event = await payload.create({
        collection: 'life-events',
        ...options,
        data: { title: 'Before', importRef: events[0]!.importRef, sourceEntries: [predecessor.id] },
      })
      await refuses('message content', bundlePlan([letter], [events[0]!]))
      expect(
        (await payload.findByID({ collection: 'life-events', id: event.id, ...options }))
          .sourceEntries,
      ).toEqual([predecessor.id])
    },
  )

  it('checks the retained legacy link destination and accepts the exact previous conversion', async () => {
    const predecessor = await seed({ ...first, bodyMarkdown: 'First\nsite' })
    const body = plainTextToLexical('First\nsite')
    const paragraph = body.root.children[1]!
    const link = {
      type: 'link',
      version: 1,
      format: '',
      indent: 0,
      direction: null,
      children: paragraph.children,
      fields: { linkType: 'custom', newTab: false, url: 'https://example.test/one' },
    }
    const rich = {
      root: { ...body.root, children: [body.root.children[0], { ...paragraph, children: [link] }] },
    }
    await payload.db.pool.query('UPDATE entries SET body = $1 WHERE id = $2', [
      rich,
      predecessor.id,
    ])
    const input = (path: string) =>
      bundlePlan([{ ...first, bodyMarkdown: `First\n\n[site](https://example.test/${path})` }])
    await refuses('message content', input('two'))
    await payload.db.pool.query('UPDATE _entries_v SET version_body = $1 WHERE parent_id = $2', [
      rich,
      predecessor.id,
    ])
    const saved = await payload.update({
      collection: 'entries',
      id: predecessor.id,
      data: { needsReview: true },
      ...options,
    })
    expect(saved.body ?? null).toBeNull()
    await refuses('message content', input('two'))
    expect((await runImport(payload, input('one'), false)).retiredEntries.retired).toBe(1)
    expect((await runImport(payload, input('one'), true)).retiredEntries.retired).toBe(1)
    expect((await runImport(payload, input('one'), true)).entries.unchanged).toBe(1)
    await refuses('message content', input('two'))
  })

  const restore = (id: number) =>
    payload.update({
      collection: 'entries',
      id,
      data: { deletedAt: null },
      trash: true,
      ...options,
    })

  it('protects a correction to the replacement after the predecessor is retired', async () => {
    await seed(first)
    const input = bundlePlan([first])
    await runImport(payload, input, true)
    const thread = (await entries()).find((row) => !row.deletedAt)!
    await correctMessage(thread.id, { body: 'Corrected after retirement' })
    await refuses('message content', input)
  })

  it('allows a restore beside a live thread with a different message', async () => {
    const predecessor = await seed(first)
    await archive.trash(predecessor.id)
    await runImport(payload, bundlePlan([letters[1]!]), true)
    expect((await restore(predecessor.id)).deletedAt ?? null).toBeNull()
    expect((await entries()).filter((row) => !row.deletedAt)).toHaveLength(2)
  })

  it('refuses an Admin trash restore of a transferred message', async () => {
    const predecessor = await seed(first)
    await runImport(payload, plan, true)
    const user = await payload.create({
      collection: 'users',
      data: { email: `${key}@example.test`, password: randomUUID() },
      ...options,
    })
    try {
      const result = await payload.update({
        collection: 'entries',
        where: { id: { equals: predecessor.id } },
        trash: true,
        data: { deletedAt: null },
        overrideAccess: false,
        user: { ...user, collection: 'users' },
      })
      expect(result.errors).toHaveLength(1)
      await expect(restore(predecessor.id)).rejects.toThrow('live thread')
      expect((await entries()).filter((row) => !row.deletedAt)).toHaveLength(3)
    } finally {
      await payload.delete({ collection: 'users', id: user.id, ...options })
    }
  })

  it('keeps one owner when both records are selected in one bulk restore', async () => {
    await seed(first)
    await runImport(payload, bundlePlan([first]), true)
    const thread = (await entries()).find((row) => !row.deletedAt)!
    await archive.trash(thread.id)
    const result = await payload.update({
      collection: 'entries',
      where,
      data: { deletedAt: null },
      trash: true,
      ...options,
    })
    expect(result.errors).toHaveLength(1)
    expect((await entries()).filter((row) => !row.deletedAt)).toHaveLength(1)
  })

  it('allows just one concurrent restore when both records are in trash', async () => {
    const predecessor = await seed(first)
    await runImport(payload, bundlePlan([first]), true)
    const thread = (await entries()).find((row) => !row.deletedAt)!
    await archive.trash(thread.id)
    const results = await Promise.allSettled([restore(predecessor.id), restore(thread.id)])
    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(results.find((result) => result.status === 'rejected')?.reason.message).toContain(
      'live thread',
    )
    expect((await entries()).filter((row) => !row.deletedAt)).toHaveLength(1)
  })

  it('refuses a partial replay and preserves every stored message', async () => {
    const original = bundlePlan(letters.slice(0, 2))
    await runImport(payload, original, true)
    await refuses('omits stored messages', bundlePlan([letters[2]!]))
    expect((await runImport(payload, original, true)).entries.unchanged).toBe(1)
  })

  it('protects a manual message without an external ID', async () => {
    const thread = await seed(first, first.correspondence.threadRef)
    await payload.update({
      collection: 'entries',
      id: thread.id,
      data: { correspondence: { messages: [{ direction: 'outbound', body: 'Keep me' }] } },
      ...options,
    })
    await refuses('omits stored messages')
  })

  it('prevents a later import from claiming another live thread’s message', async () => {
    await runImport(payload, bundlePlan([first]), true)
    const moved = { ...first, correspondence: letters[8]!.correspondence }
    await refuses('another live thread', bundlePlan([moved]))
  })

  it('requires a verified thread reference on legacy messages before retirement', async () => {
    const predecessor = await seed(first)
    const assign = (threadRef: string | null) =>
      payload.update({
        collection: 'entries',
        id: predecessor.id,
        data: { correspondence: { threadRef } },
        ...options,
      })
    await assign(null)
    await refuses('missing threadRef')
    await assign(letters[8]!.correspondence.threadRef)
    await refuses('legacy correspondence')
    await assign(first.correspondence.threadRef)
    for (const apply of [false, true]) {
      expect((await runImport(payload, plan, apply)).retiredEntries.retired).toBe(1)
    }
  })

  it('refuses two predecessors with one message identity', async () => {
    await seed(first)
    await seed({ ...first, bodyMarkdown: 'Different text' })
    await refuses('two entries share one importRef')
  })

  it('refuses to drop an extra manual citation when remapping an event', async () => {
    const predecessor = await seed(first)
    const manual = await archive.entry('An independent citation')
    const sourceEntries = [predecessor.id, manual.id]
    const event = await payload.create({
      collection: 'life-events',
      data: { title: 'Manual citation', importRef: events[0]!.importRef, sourceEntries },
      ...options,
    })
    await refuses('citation would be lost')
    const saved = await payload.findByID({ collection: 'life-events', id: event.id, ...options })
    expect(saved.sourceEntries).toEqual(sourceEntries)
  })

  it('does not retire into trash', async () => {
    await seed(first)
    const thread = await seed(first, first.correspondence.threadRef)
    await payload.update({
      collection: 'entries',
      id: thread.id,
      data: { deletedAt: new Date().toISOString() },
      ...options,
    })
    await refuses('replacement thread is trashed')
  })

  it('refuses an event outside the bundle or a citation mapped to the wrong thread', async () => {
    const entry = await seed(first)
    for (const importRef of [`other:${key}`, events[2]!.importRef]) {
      const event = await payload.create({
        collection: 'life-events',
        data: { title: 'Unmapped', importRef, sourceEntries: [entry.id] },
        ...options,
      })
      await refuses('citation would be lost')
      const saved = await payload.findByID({ collection: 'life-events', id: event.id, ...options })
      expect(saved.sourceEntries).toEqual([entry.id])
      await payload.delete({ collection: 'life-events', id: event.id, ...options })
    }
  })

  it('protects creative seed references, including trashed seeds', async () => {
    const entry = await seed(first)
    const idea = await payload.create({
      collection: 'creative-seeds',
      data: { workingQuestion: 'Synthetic?', seedType: 'arc', riffs: [entry.id] },
      ...options,
    })
    try {
      await refuses('creative seed')
      await payload.update({
        collection: 'creative-seeds',
        id: idea.id,
        data: { deletedAt: writtenAt },
        ...options,
      })
      await refuses('creative seed')
    } finally {
      await payload.delete({ collection: 'creative-seeds', id: idea.id, trash: true, ...options })
    }
  })

  it('protects incoming rich-text links to a legacy message', async () => {
    const entry = await seed(first)
    const body = plainTextToLexical('Keep link')
    const paragraph = body.root.children[0]!
    const citation = {
      type: 'link',
      version: 3,
      children: paragraph.children,
      fields: {
        linkType: 'internal',
        newTab: false,
        doc: { relationTo: 'entries', value: entry.id },
      },
    }
    const diary = await payload.create({
      collection: 'entries',
      data: {
        title: 'Holder',
        kind: 'diary',
        body: {
          root: { ...body.root, children: [{ ...paragraph, children: [citation] }] },
        } as never,
      },
      ...options,
    })
    try {
      await refuses('entry links')
    } finally {
      await payload.delete({ collection: 'entries', id: diary.id, trash: true, ...options })
    }
  })

  it('refuses retirement when the message is missing from the replacement plan', async () => {
    await seed(first)
    await expect(
      runImport(payload, { ...plan, entries: plan.entries.slice(1) }, true),
    ).rejects.toThrow('replacement message')
    expect((await entries()).map((row) => row.deletedAt ?? null)).toEqual([null])
  })

  it('rolls back every replacement when evidence cites a legacy message', async () => {
    const entry = await seed(first)
    const claim = await payload.create({
      collection: 'claims',
      data: { statement: 'Synthetic claim', kind: 'claim', language: 'en' },
      ...options,
    })
    try {
      await payload.create({
        collection: 'mentions',
        data: {
          claim: claim.id,
          entry: entry.id,
          voiceType: 'self',
          verbatimExcerpt: first.bodyMarkdown,
        },
        ...options,
      })
      await refuses('have mentions')
    } finally {
      await payload.delete({ collection: 'claims', id: claim.id, ...options })
    }
  })

  it('refuses new evidence and citations to a retired entry through the Local API', async () => {
    const entry = await seed(first)
    await runImport(payload, plan, true)
    const claim = await archive.make('claims', {
      statement: `Claim ${archive.tag}`,
      kind: 'claim',
      language: 'en',
    })
    await expect(
      payload.create({
        collection: 'mentions',
        data: {
          claim: claim.id,
          entry: entry.id,
          voiceType: 'self',
          verbatimExcerpt: first.bodyMarkdown,
        },
        ...options,
      }),
    ).rejects.toThrow('live entry')
    await expect(
      payload.create({
        collection: 'life-events',
        data: { title: `Late event ${archive.tag}`, sourceEntries: [entry.id] },
        ...options,
      }),
    ).rejects.toThrow('live entry')
    await expect(
      payload.create({
        collection: 'creative-seeds',
        data: { workingQuestion: `Late riff ${archive.tag}`, seedType: 'arc', riffs: [entry.id] },
        ...options,
      }),
    ).rejects.toThrow('live entry')
  })

  it.each(['extraction', 'retirement'])(
    'serializes evidence with retirement when %s goes first',
    async (leader) => {
      const entry = await seed(first)
      const claim = await archive.make('claims', {
        statement: `Evidence ${archive.tag}`,
        kind: 'claim',
        language: 'en',
      })
      const event = await payload.create({
        collection: 'life-events',
        data: { title: 'To remap', importRef: events[0]!.importRef, sourceEntries: [entry.id] },
        ...options,
      })
      const extract = () =>
        archive.callTool('commit_entry_extraction', {
          entryId: entry.id,
          expectedContentFingerprint: entry.processing?.contentFingerprint,
          mentionsToCreate: [
            {
              claim: { claimId: claim.id },
              voiceType: 'self',
              verbatimExcerpt: first.bodyMarkdown,
            },
          ],
        })
      const retire = () => runImport(payload, plan, true)
      const extractionFirst = leader === 'extraction'
      const gate = await payload.db.pool.connect()
      const waitingFor = async (pid?: number) => {
        const { rows } = await gate.query<{ pid: number }>(
          'SELECT pid FROM pg_locks WHERE NOT granted AND coalesce($1::int, pg_backend_pid()) = ANY(pg_blocking_pids(pid))',
          [pid],
        )
        return rows[0]?.pid
      }
      const operations: Promise<PromiseSettledResult<unknown>>[] = []
      const start = (work: Promise<unknown>) => {
        operations.push(Promise.allSettled([work]).then(([result]) => result))
      }
      try {
        await gate.query('BEGIN')
        if (extractionFirst)
          await gate.query('SELECT id FROM claims WHERE id = $1 FOR UPDATE', [claim.id])
        else await gate.query('SELECT id FROM life_events WHERE id = $1 FOR UPDATE', [event.id])
        start(extractionFirst ? extract() : retire())
        await expect.poll(() => waitingFor()).toBeDefined()
        const blocked = await waitingFor()
        start(extractionFirst ? retire() : extract())
        await expect.poll(() => waitingFor(blocked)).toBeDefined()
      } finally {
        await gate.query('ROLLBACK')
        gate.release()
        await Promise.all(operations)
      }
      const [leading, following] = await Promise.all(operations)
      expect(leading?.status).toBe('fulfilled')
      if (extractionFirst) {
        expect(leading).toMatchObject({ value: { data: { status: 'committed' } } })
        expect(following).toMatchObject({
          status: 'rejected',
          reason: { message: expect.stringContaining('have mentions') },
        })
      } else {
        expect(following).toMatchObject({
          status: 'fulfilled',
          value: { isError: true, data: { error: 'entry-not-found' } },
        })
      }
      expect(await archive.count('mentions', { entry: { equals: entry.id } })).toBe(
        extractionFirst ? 1 : 0,
      )
      expect(Boolean((await entries()).find((row) => row.id === entry.id)?.deletedAt)).toBe(
        !extractionFirst,
      )
    },
  )

  it('remaps four existing citations from thirteen messages to live threads exactly once', async () => {
    const predecessors = new Map<string, number>()
    for (const letter of letters) predecessors.set(letter.importRef, (await seed(letter)).id)
    const citations = []
    for (const [index, event] of events.entries()) {
      const letter = cited[index]!
      const saved = await payload.create({
        collection: 'life-events',
        data: {
          title: event.title,
          importRef: event.importRef,
          sourceEntries: [predecessors.get(letter.importRef)!],
          status: 'confirmed',
        },
        ...options,
      })
      citations.push({ id: saved.id, target: letter.correspondence.threadRef })
    }
    for (const pass of [1, 2]) {
      const result = await runImport(payload, plan, true)
      expect(result.retiredEntries).toEqual(
        pass === 1 ? { retired: 13, alreadyRetired: 0 } : { retired: 0, alreadyRetired: 13 },
      )
      expect(result.entries).toMatchObject({ create: pass === 1 ? 3 : 0, update: 0, relinked: 0 })
      expect(result.lifeEvents).toEqual({
        create: 0,
        update: pass === 1 ? 4 : 0,
        unchanged: pass === 1 ? 0 : 4,
      })
      const live = (await entries()).filter((entry) => !entry.deletedAt)
      expect(live).toHaveLength(3)
      for (const thread of live) {
        const expected = letters.filter(
          (letter) => letter.correspondence.threadRef === thread.processing?.importRef,
        )
        expect(
          thread.correspondence?.messages?.map((message) => message.externalId).sort(),
        ).toEqual(expected.map((letter) => letter.importRef).sort())
      }
      for (const { id, target } of citations) {
        const event = await payload.findByID({ collection: 'life-events', id, ...options })
        expect(event.sourceEntries).toEqual([
          live.find((entry) => entry.processing?.importRef === target)!.id,
        ])
      }
    }
  })
})
