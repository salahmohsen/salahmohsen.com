import { createPayloadRequest } from 'payload'
import { describe, expect, it } from 'vitest'

import { archiveMcp } from '../../../../../test/archive-mcp.test-utils'
import { searchLanes } from './claim-candidates'

const archive = archiveMcp()
const claim = async (name: string) =>
  (
    await archive.make('claims', {
      kind: 'claim',
      statement: name + ' ' + archive.tag,
      language: 'mixed',
    })
  ).id

const commit = (
  entry: { id: number; fingerprint: string },
  mentionsToCreate: object[],
  extra: Record<string, unknown> = {},
) =>
  archive.callTool('commit_entry_extraction', {
    entryId: entry.id,
    expectedContentFingerprint: entry.fingerprint,
    model: 'synthetic',
    mentionsToCreate,
    ...extra,
  })
const self = (claimId: number, verbatimExcerpt: string) => ({
  claim: { claimId },
  verbatimExcerpt,
  voiceType: 'self',
  stance: 'assert',
})

const readSeed = (id: number) =>
  archive.payload.findByID({ collection: 'creative-seeds', id, depth: 0, overrideAccess: true })

describe('invited evidence', () => {
  it('limits semantic, polarity, bilingual lexical and source lanes before ranking', async () => {
    const included = await archive.entry('أفكر في التحول.\nChanging course.')
    const excluded = await archive.entry('Uninvited.')
    const work = await archive.make('sources', { type: 'book', title: 'Work ' + archive.tag })
    const arabic = await claim('التَحَوّل')
    const english = await claim('change')
    const hidden = await claim('change تحول')
    const passage = 'Changing course.'
    const fromWork = { voiceType: 'source', sourceId: work.id }
    expect(
      (
        await commit(included, [
          self(arabic, 'أفكر في التحول.'),
          { ...self(english, passage), ...fromWork },
        ])
      ).data.status,
    ).toBe('committed')
    expect(
      (await commit(excluded, [{ ...self(hidden, 'Uninvited.'), ...fromWork }])).data.status,
    ).toBe('committed')
    const vector = (index: number) =>
      Array.from({ length: 1024 }, (_, position) => Number(position === index))
    const queryVector = vector(0)
    const oppositeVector = vector(1)
    await archive.setEmbedding(arabic, queryVector)
    await archive.setEmbedding(english, oppositeVector)
    await archive.setEmbedding(hidden, queryVector)
    const req = await createPayloadRequest({ payload: archive.payload })
    const search = (entryIds: number[]) =>
      searchLanes(req, {
        entryIds,
        queryVector,
        oppositeVector,
        queryText: 'تحول',
        englishPivot: 'change',
        limit: 3,
      })
    const results = await search([included.id])
    expect(results.semantic.map((hit) => hit.id)).toEqual([arabic, english])
    expect(results.polarity.map((hit) => hit.id)).toEqual([english, arabic])
    expect(results.sources.map((hit) => hit.id)).toEqual([english])
    expect(results.lexical.map((hit) => hit.id).toSorted()).toEqual([arabic, english].toSorted())
    for (const lane of Object.values(await search([included.id, excluded.id]))) {
      expect(lane.map((hit) => hit.id)).toContain(hidden)
    }
  })

  it('reads a bounded original without graph or owner fields, and hides trash', async () => {
    const entry = await archive.entry('أول\nsecond\nlast', {
      processing: { importRef: 'private-key' },
    })
    const original = await archive.callTool('read_original_context', {
      entryId: entry.id,
      offset: 4,
      length: 6,
    })
    expect(original.data).toEqual({
      id: entry.id,
      passage: 'second',
      nextOffset: 10,
      kind: 'diary',
      language: 'ar-eg',
      datePrecision: 'exact',
      occurredAt: null,
      contentFingerprint: entry.fingerprint,
    })
    await archive.trash(entry.id)
    expect((await archive.callTool('read_original_context', { entryId: entry.id })).data).toEqual({
      error: 'entry-not-found',
    })
  })

  it('keeps negation, code switching and the complete qualifying clause', async () => {
    const text = 'مش دايماً بقول yes، بس ساعات.'
    const entry = await archive.entry(text)
    const id = await claim('conditional')
    for (const change of [
      'دايماً بقول yes، بس ساعات.',
      'مش دايماً بقول yes',
      'مش دايمًا بقول yes، بس ساعات.',
      'مش  دايماً بقول yes، بس ساعات.',
    ]) {
      expect((await commit(entry, [self(id, change)])).data).toMatchObject({
        error: 'invalid-batch',
        invalidExcerpts: [{ index: 0, excerpt: change }],
      })
    }
    expect((await commit(entry, [{ ...self(id, text), stance: 'lean' }])).data.status).toBe(
      'committed',
    )
    const { docs } = await archive.payload.find({
      collection: 'mentions',
      where: { entry: { equals: entry.id } },
      depth: 0,
      overrideAccess: true,
    })
    expect(docs).toMatchObject([
      {
        verbatimExcerpt: text,
        stance: 'lean',
        engine: { model: 'synthetic', inputFingerprint: entry.fingerprint, version: 'archive-v2' },
      },
    ])
    await archive.payload.update({
      collection: 'mentions',
      id: docs[0]!.id,
      data: { stance: 'reject' },
      overrideAccess: true,
    })
    expect((await commit(entry, [self(id, text)], { forceReextract: true })).data.status).toBe(
      'already-extracted',
    )
    expect(await archive.count('mentions', { entry: { equals: entry.id } })).toBe(1)
    expect(
      await archive.count('mentions', {
        entry: { equals: entry.id },
        stance: { equals: 'reject' },
      }),
    ).toBe(1)
  })

  it('distinguishes inbound, outbound and quoted voices, and permits zero claims for dreams', async () => {
    const person = await archive.make('people', { name: 'Speaker ' + archive.tag })
    const entry = await archive.entry('unused', {
      kind: 'correspondence',
      correspondence: {
        messages: [
          { direction: 'inbound', from: person.id, body: 'I disagree.' },
          { direction: 'outbound', body: 'I agree.' },
        ],
      },
    })
    const id = await claim('position')
    const inbound = self(id, 'I disagree.')
    expect((await commit(entry, [inbound])).data.error).toBe('invalid-batch')
    expect(
      (
        await commit(entry, [
          { ...inbound, voiceType: 'external-person', personId: person.id },
          self(id, 'I agree.'),
        ])
      ).data.status,
    ).toBe('committed')
    for (const [kind, text] of [
      ['dream', 'I agree.'],
      ['reflection', '> I agree.'],
    ] as const) {
      const other = await archive.entry(text, { kind })
      expect((await commit(other, [self(id, text)])).data.error).toBe('invalid-batch')
      expect((await commit(other, [])).data.status).toBe('committed')
      expect(await archive.count('mentions', { entry: { equals: other.id } })).toBe(0)
    }
  })

  it('traces both sides and exceptions through scoring without disclosing excluded evidence', async () => {
    const early = await claim('early')
    const late = await claim('late')
    const first = await archive.entry('Before.\nNo access.\nAfter.', { occurredAt: '2020-01-01' })
    const second = await archive.entry('Access restored.', { occurredAt: '2020-02-01' })
    const exception = await archive.entry('Except weekends.', { occurredAt: '2020-02-02' })
    const excluded = await archive.entry('HIDDEN-EVIDENCE', { occurredAt: '2020-02-03' })
    const edge = {
      source: { claimId: late },
      target: { claimId: early },
      type: 'evolves-from',
      rationale: 'access changed',
      qualification: 'weekdays only',
    }
    expect((await commit(first, [self(early, 'No access.')])).data.status).toBe('committed')
    const reversed = { ...edge, source: edge.target, target: edge.source }
    expect(
      (await commit(second, [self(late, 'Access restored.')], { connectionsToCreate: [reversed] }))
        .data.error,
    ).toBe('validation-failed')
    expect(await archive.count('mentions', { entry: { equals: second.id } })).toBe(0)
    expect(
      (await commit(second, [self(late, 'Access restored.')], { connectionsToCreate: [edge] })).data
        .status,
    ).toBe('committed')
    expect(
      (await commit(exception, [{ ...self(late, 'Except weekends.'), stance: 'reject' }])).data
        .status,
    ).toBe('committed')
    expect(
      (await commit(excluded, [{ ...self(late, 'HIDDEN-EVIDENCE'), stance: 'hunch' }])).data.status,
    ).toBe('committed')
    const score = () => archive.callTool('score_creative_seeds')
    expect((await score()).isError).toBe(false)
    const {
      docs: [seed],
    } = await archive.payload.find({
      collection: 'creative-seeds',
      where: { claims: { in: [early] }, seedType: { equals: 'arc' } },
      depth: 0,
      overrideAccess: true,
    })
    if (!seed) throw new Error('Missing arc')
    expect(seed.supportingMentions).toHaveLength(2)
    expect(seed.counterevidenceMentions).toHaveLength(1)
    expect(seed.engine).toMatchObject({ version: 'archive-v2', model: 'deterministic' })
    const connectionId = seed.connections?.[0]
    const entryIds = [first.id, second.id, exception.id]
    const explore = (focus: object, scope: object) =>
      archive.callTool('explore_evidence', { focus, ...scope })
    for (const focus of [{ connectionId }, { seedId: seed.id }, { claimIds: [early, late] }]) {
      const response = await explore(focus, { entryIds })
      expect(response.data).toMatchObject({
        connections: [
          {
            id: connectionId,
            sourceClaimId: late,
            targetClaimId: early,
            rationale: null,
            qualification: null,
          },
        ],
        sides: expect.arrayContaining([
          expect.objectContaining({
            claimId: early,
            grounds: [expect.objectContaining({ context: 'Before.\nNo access.\nAfter.' })],
          }),
          expect.objectContaining({
            claimId: late,
            grounds: [expect.objectContaining({ entryId: second.id })],
            counterevidence: [expect.objectContaining({ entryId: exception.id })],
          }),
        ]),
      })
      expect(response.text).not.toContain('HIDDEN-EVIDENCE')
      const full = await explore(focus, { entryIds: [...entryIds, excluded.id] })
      expect(full.data).toMatchObject({
        connections: [{ rationale: edge.rationale, qualification: edge.qualification }],
      })
      const partial = await explore(focus, {
        entryIds: [...entryIds, excluded.id],
        excludeEntryId: excluded.id,
      })
      expect(partial.data).toEqual(response.data)
      const onlyFirst = await explore(focus, { entryIds: [first.id] })
      expect(onlyFirst.data).toMatchObject({ connections: [], sides: [{ claimId: early }] })
      expect(onlyFirst.text).not.toContain('Access restored.')
    }
    await archive.payload.update({
      collection: 'creative-seeds',
      id: seed.id,
      data: { counterevidenceMentions: [], premise: 'Owner edit' },
      overrideAccess: true,
    })
    const edited = await readSeed(seed.id)
    expect((await score()).isError).toBe(false)
    expect(await readSeed(seed.id)).toEqual(edited)
    await archive.payload.update({
      collection: 'connections',
      id: Number(connectionId),
      data: { status: 'dismissed' },
      overrideAccess: true,
    })
    const next = await archive.entry('Later.', { occurredAt: '2021-01-01' })
    expect(
      (await commit(next, [self(late, 'Later.')], { connectionsToCreate: [edge] })).data.error,
    ).toBe('connection-already-reviewed-or-proposed')
    expect((await explore({ connectionId }, { entryIds })).data).toEqual({
      connections: [],
      sides: [],
    })
  })
})
