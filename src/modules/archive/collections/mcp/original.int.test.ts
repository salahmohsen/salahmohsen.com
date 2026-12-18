import { expect, it } from 'vitest'
import { archiveMcp } from '../../../../../test/archive-mcp.test-utils'
const archive = archiveMcp()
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

it('keeps the existing proposal after an unrelated edit to the original', async () => {
  const excerpt = 'I moved.'
  const entry = await archive.entry(excerpt)
  const claim = await archive.make('claims', {
    kind: 'claim',
    language: 'en',
    statement: 'Move ' + archive.tag,
  })
  const title = 'Proposed ' + archive.tag
  const submit = (expectedContentFingerprint: string) =>
    archive.callTool('commit_entry_extraction', {
      entryId: entry.id,
      model: 'synthetic',
      expectedContentFingerprint,
      mentionsToCreate: [
        { claim: { claimId: claim.id }, verbatimExcerpt: excerpt, voiceType: 'self' },
      ],
      lifeEventsToPropose: [{ title, dateProvenance: { anchorPhrase: excerpt } }],
    })
  expect((await submit(entry.fingerprint)).data.status).toBe('committed')
  const {
    docs: [proposal],
  } = await archive.payload.find({
    collection: 'life-events',
    where: { title: { equals: title } },
    depth: 0,
    overrideAccess: true,
  })
  if (!proposal) throw new Error('Missing proposal')
  await archive.payload.update({
    collection: 'life-events',
    id: proposal.id,
    data: { status: 'confirmed' },
    overrideAccess: true,
  })
  const updated = await archive.payload.update({
    collection: 'entries',
    id: entry.id,
    data: { title: 'Updated ' + archive.tag },
    overrideAccess: true,
  })
  expect((await submit(updated.processing!.contentFingerprint!)).data.status).toBe('committed')
  expect(await archive.count('life-events', { title: { equals: title } })).toBe(1)
  expect(
    (
      await archive.payload.findByID({
        collection: 'life-events',
        id: proposal.id,
        overrideAccess: true,
      })
    ).status,
  ).toBe('confirmed')
})
