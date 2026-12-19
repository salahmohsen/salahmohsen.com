import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { expect, it } from 'vitest'
import { invitationFixture } from '../../../../../test/invitation.test-utils'
import { provenance } from './engine'

const { archive, invitation, post, begin, connect } = invitationFixture()
const close = (run: string) => archive.callTool('close_invitation', { run })
const knowledge = (run: string, entryId: number, category: string) =>
  archive.callTool('invited_knowledge', { run, entryId, category })
const read = (run: string, entryId: number, offset = 0) =>
  archive.callTool('reread_original', { run, entryId, offset })

const claimFor = async (text: string, stance: string) => {
  const entry = await archive.entry(text)
  const { id, fingerprint } = entry
  const statement = text + archive.tag
  const engine = (key: unknown) => provenance('synthetic', fingerprint, key)
  const claim = await archive.make('claims', {
    statement,
    kind: 'claim',
    language: 'mixed',
    engine: engine([id, 'claim', statement]),
  })
  const mention = await archive.make('mentions', {
    entry: id,
    claim: claim.id,
    verbatimExcerpt: text,
    voiceType: 'self',
    stance,
    engine: engine([id, fingerprint, claim.id, text]),
  })
  return { entry, claim: claim.id, statement, mention: mention.id }
}

it('requires complete grounds on both sides, keeps qualifications and drops dismissed, other-voice and out-of-scope evidence', async () => {
  const a = await claimFor('قررت بدري.', 'assert')
  const b = await claimFor('I might wait.', 'hunch')
  const edge = await archive.make('connections', {
    sourceClaim: a.claim,
    targetClaim: b.claim,
    type: 'supports',
    rationale: 'different stages',
    qualification: 'uncertain timing',
    status: 'proposed',
    engine: provenance('synthetic', a.entry.fingerprint, ['supports', a.claim, b.claim]),
  })
  const db = archive.payload.db.drizzle
  await db.execute(
    sql`UPDATE mentions SET updated_at=created_at WHERE id IN (${a.mention},${b.mention})`,
  )
  await db.execute(sql`UPDATE connections SET updated_at=created_at WHERE id=${edge.id}`)
  const entryId = a.entry.id
  const run = await begin([entryId, b.entry.id], ['claims', 'connections'])

  expect((await knowledge(run, entryId, 'claims')).data.error).toBe('read_original_first')
  await read(run, entryId)
  expect((await knowledge(run, entryId, 'sources')).data.error).toBe('unavailable')
  const connections = async () => (await knowledge(run, entryId, 'connections')).data.items
  expect(await connections()).toEqual([])
  await read(run, b.entry.id)
  expect(await connections()).toMatchObject([
    {
      status: 'proposed',
      qualification: 'uncertain timing',
      source: { statement: a.statement },
      target: { evidence: [{ stance: 'hunch', voice: 'self' }] },
    },
  ])
  await db.execute(
    sql`UPDATE connections SET updated_at=created_at+interval '1 millisecond' WHERE id=${edge.id}`,
  )
  expect(await connections()).toEqual([])
  await db.execute(sql`UPDATE connections SET updated_at=created_at WHERE id=${edge.id}`)
  await db.execute(sql`UPDATE mentions SET engine_input_fingerprint='stale' WHERE id=${b.mention}`)
  expect(await connections()).toEqual([])
  await db.execute(
    sql`UPDATE mentions SET engine_input_fingerprint=${b.entry.fingerprint} WHERE id=${b.mention}`,
  )
  expect(await connections()).toHaveLength(1)
  await db.execute(sql`UPDATE connections SET status='dismissed' WHERE id=${edge.id}`)
  expect(await connections()).toEqual([])
  await db.execute(sql`UPDATE mentions SET voice_type='source' WHERE id=${b.mention}`)
  expect((await knowledge(run, b.entry.id, 'claims')).data.items).toEqual([])
  expect((await knowledge(run, entryId, 'claims')).data.items).toMatchObject([
    { statement: a.statement },
  ])
  const outside = await archive.entry('Hidden.')
  await archive.make('mentions', {
    entry: outside.id,
    claim: a.claim,
    voiceType: 'self',
    stance: 'reject',
    verbatimExcerpt: 'Hidden.',
    engine: provenance('synthetic', outside.fingerprint, [
      outside.id,
      outside.fingerprint,
      a.claim,
      'Hidden.',
    ]),
  })
  expect((await knowledge(run, entryId, 'claims')).data.items).toEqual([])
  await archive.trash(outside.id)
  expect((await knowledge(run, entryId, 'claims')).data.items).toEqual([])
  await close(run)
})

it('returns only a named source after the entire original was opened and refuses seed access', async () => {
  const title = 'Book ' + archive.tag
  const named = await archive.make('sources', { title, type: 'book', creator: 'Omitted' })
  const other = await archive.make('sources', { title: 'Unmentioned ' + archive.tag, type: 'film' })
  const { id } = await archive.entry('🔔'.repeat(4010) + title, {
    subjects: [named, other].map((s) => ({ relationTo: 'sources', value: s.id })),
  })
  expect(
    (
      await invitation({
        action: 'prepare',
        entryIds: [id],
        binding: randomUUID(),
        mode: 'read',
        knowledge: ['seeds'],
      })
    ).status,
  ).toBe(400)
  const run = await begin([id], ['sources'])
  await read(run, id, 4000)
  expect((await knowledge(run, id, 'sources')).data.error).toBe('read_original_first')
  await read(run, id)
  expect((await knowledge(run, id, 'sources')).data.items).toEqual([
    { title, type: 'book', voice: 'source', endorsement: 'unknown' },
  ])
  await close(run)
})

it('only returns a kept reading with all original dependencies current and every reference opened', async () => {
  const evidence = await Promise.all(
    ['I chose early.', 'استنيت الرد.'].map(async (excerpt) => ({
      entryId: (await archive.entry(excerpt)).id,
      excerpt,
      start: 0,
      end: Array.from(excerpt).length,
      role: 'support',
      stance: 'assert',
    })),
  )
  const ids = evidence.map((e) => e.entryId)
  const extra = await archive.entry('Uncited.')
  const all = [...ids, extra.id]
  const discover = await begin(all, [], 'discover')
  for (const id of ids) await read(discover, id)
  const offer = {
    model: 'synthetic',
    title: archive.tag,
    reading: 'A contrast',
    whyNow: 'Timing',
    alternative: 'Sequence',
    question: 'When?',
    objection: 'Separate decisions',
    gap: 'Missing dates',
    overturn: 'One date',
    chronology: 'contrast',
    evidence,
  }
  expect((await archive.callTool('finish_discovery', { run: discover, offer })).data.status).toBe(
    'closed',
  )
  const item = async () =>
    (await (await post({ action: 'list' })).json()).items.find(
      (d: { title: string }) => d.title === archive.tag,
    )
  const decide = async (action: string) => {
    const { id, revision } = await item()
    expect(
      (
        await post({
          action,
          id,
          revision,
          ...(action === 'delete' ? { confirmDelete: true } : {}),
        })
      ).status,
    ).toBe(200)
  }
  const lookup = async (run: string) => (await knowledge(run, ids[0]!, 'discoveries')).data.items
  const partial = await begin(ids, ['discoveries'])
  for (const id of ids) await read(partial, id)
  expect(await lookup(partial)).toEqual([])
  await decide('keep')
  expect(await lookup(partial)).toEqual([])
  await close(partial)
  const relay = await connect({ mode: 'read', entryIds: all, knowledge: ['discoveries'] })
  const kept = async () =>
    (await relay.call('invited_knowledge', { entryId: ids[0], category: 'discoveries' }))
      .structuredContent.items
  await relay.call('reread_original', { entryId: ids[0] })
  expect(await kept()).toEqual([])
  await relay.call('reread_original', { entryId: ids[1] })
  expect(await kept()).toMatchObject([
    { tentative: true, status: 'kept', objection: offer.objection, alternative: offer.alternative },
  ])
  await decide('dismiss')
  expect(await kept()).toEqual([])
  await decide('delete')
  await expect(relay.call('invited_scope')).rejects.toThrow('grant_ended')
})
