import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { getPayload, ValidationError, type Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import config from '@/payload.config'
import type { Agent, Entry } from '@/payload-types'
import { extractEntryText } from '@/modules/archive/model/entry-text'
import type { ImportPlanInput } from '@/modules/archive/model/import-plan'
import { runImport } from '@/modules/archive/server/archive-import'
import { obsidianPlan, timelineImportPlan } from '@/modules/archive/server/archive-import-input'

const tag = randomUUID().slice(0, 8)
const kasraName = `ِسارة ${tag}`
const linaName = `Lina ${tag}`
const letterRef = `gmail:msg:${tag}a`
const diaryRef = `gcal:diary:${tag}b`
const eventRef = `gcal:diary:${tag}c`
const diaryPrefix = 'obsidian:6- Diary/190'

const vaultFiles: Record<string, string> = {
  [`Contacts/${kasraName}.md`]: `---\naliases:\n  - Sara ${tag}\n  - ${kasraName}\ntags:\n  - Contact\n---\nمحادثة تجريبية\n`,
  [`Contacts/${linaName}.md`]: '---\naliases:\n---\n',
  [`Contacts/Orphan ${tag}.md`]: 'no frontmatter',
  'Contacts/README.md': 'ignored',
  [`2- Tags/Contacts/${linaName}.md`]: '---\naliases:\n---\n',
  [`1- Source Material/Books/Sand Book ${tag}.md`]: '---\nauthor: "[[Ada Writer]]"\n---\n',
  [`- Inbox/Film ${tag} 1999 - Dir Tester.md`]: 'film body',
  '3- indexes/Dreams.md': '- [dream](../6-%20Diary/1901/1901-02-04.md)\n',
  '6- Diary/1901/1901-02-03.md': `---\nDate: "1901-02-03 - 21:30"\ntags:\n  - fiction\n---\n# عنوان ${tag}\n### فرع\nسطر أول\nسطر **ثان** ${'نص عربي طويل '.repeat(30)}[site](https://example.com/${tag})\n\nمقطع جديد مع [[${kasraName}]] و [x](../../../2-%20Tags/Contacts/${encodeURIComponent(linaName)}.md) و [[Sand Book ${tag}]]\n\n- بند\n  - فرع\n\n> اقتباس\n> ثان\n`,
  '6- Diary/1901/1901-02-04.md': '---\ntags:\n  - handwritten-scan\n---\nحلم الليلة\nيتبع\n',
  '6- Diary/1901/4-5-1901.md': 'Plain English day',
  '6- Diary/1901/1901-02-03.en.md': 'The same day in English',
  '6- Diary/1901/1901-02-06.md':
    '---\nReference:\n  - "[[2- Tags/Poems|Poems]]"\n---\nقصيدة\nبيت ثان\n\nمقطع ثان\n',
  '6- Diary/1901/1901-02-07.md': '---\ntags:\n  - gmail-archive\n---\nexcluded mail',
  '6- Diary/1901/1901-02-08.md': '',
  '6- Diary/README.md': 'ignored',
}

const bundle = {
  version: 1,
  generatedAt: '1903-01-01T00:00:00Z',
  chapters: [],
  entries: [
    {
      importRef: letterRef,
      kind: 'correspondence',
      title: `رسالة ${tag}`,
      bodyMarkdown: 'سطر أول\nسطر ثان\n\n<https://example.com/letter>',
      language: 'mixed',
      datePrecision: 'exact',
      occurredAt: '1902-03-04',
      writtenAt: '1902-03-04T10:30:00+02:00',
      subjectPeopleNames: [linaName],
      correspondence: { sender: 'a', recipient: 'b', threadRef: null, direction: 'inbound' },
    },
    {
      importRef: diaryRef,
      kind: 'diary',
      title: `يوم ${tag}`,
      bodyMarkdown: 'ملاحظة',
      language: 'ar-eg',
      datePrecision: 'exact',
      occurredAt: '1902-03-05',
      writtenAt: null,
      subjectPeopleNames: [],
      correspondence: null,
    },
  ],
  lifeEvents: [
    {
      importRef: eventRef,
      title: `حدث ${tag}`,
      occurredAt: '1902-03-04',
      datePrecision: 'exact',
      status: 'confirmed',
      sourceEntryImportRefs: [letterRef],
    },
  ],
}

const zero = { create: 0, update: 0, unchanged: 0 }

describe('archive importers', () => {
  let payload: Payload
  let root: string
  let vault: string
  let bundlePath: string
  let agent: Agent & { collection: 'agents' }
  const extra = [{ type: undefined, path: `- Inbox/Film ${tag} 1999 - Dir Tester.md` }]

  const obsidian = async (apply: boolean) =>
    runImport(
      payload,
      await obsidianPlan({
        importer: 'obsidian',
        apply,
        vault,
        timeZone: 'UTC',
        extraSources: extra,
      }),
      apply,
    )
  const timeline = async (apply: boolean) =>
    runImport(
      payload,
      await timelineImportPlan({ importer: 'timeline', apply, bundle: bundlePath }),
      apply,
    )

  const write = async (path: string, text: string) => {
    await mkdir(dirname(join(vault, path)), { recursive: true })
    await writeFile(join(vault, path), text)
  }

  const importedEntries = async (trash = false) =>
    (
      await payload.find({
        collection: 'entries',
        where: {
          or: [
            { 'processing.importRef': { like: diaryPrefix } },
            { 'processing.importRef': { like: tag } },
          ],
        },
        pagination: false,
        trash,
        overrideAccess: true,
        depth: 0,
      })
    ).docs

  const entryByRef = async (ref: string) => {
    const doc = (await importedEntries(true)).find((entry) => entry.processing?.importRef === ref)
    if (!doc) throw new Error('entry missing')
    return doc
  }

  const versionCount = async (id: number) =>
    (
      await payload.countVersions({
        collection: 'entries',
        where: { parent: { equals: id } },
        overrideAccess: true,
      })
    ).totalDocs

  const taggedPeople = async () =>
    (
      await payload.find({
        collection: 'people',
        where: { name: { contains: tag } },
        pagination: false,
        overrideAccess: true,
        depth: 0,
      })
    ).docs

  const taggedSources = async () =>
    (
      await payload.find({
        collection: 'sources',
        where: { title: { contains: tag } },
        pagination: false,
        overrideAccess: true,
        depth: 0,
      })
    ).docs

  beforeAll(async () => {
    payload = await getPayload({ config })
    await deleteImported()
    root = await mkdtemp(join(tmpdir(), 'archive-import-'))
    vault = join(root, 'vault')
    bundlePath = join(root, 'bundle.json')
    for (const [path, text] of Object.entries(vaultFiles)) await write(path, text)
    await writeFile(bundlePath, JSON.stringify(bundle))
    agent = {
      ...(await payload.create({
        collection: 'agents',
        data: { name: `agent-${tag}`, apiKey: randomUUID() },
        overrideAccess: true,
      })),
      collection: 'agents',
    }
  })

  const deleteImported = async () => {
    const trash = true
    const refs = {
      or: [
        { 'processing.importRef': { like: diaryPrefix } },
        { 'processing.importRef': { like: tag } },
      ],
    }
    await payload.delete({
      collection: 'life-events',
      where: { importRef: { like: tag } },
      overrideAccess: true,
    })
    await payload.delete({
      collection: 'life-events',
      where: { title: { contains: tag } },
      overrideAccess: true,
    })
    await payload.delete({ collection: 'entries', where: refs, trash, overrideAccess: true })
    await payload.delete({
      collection: 'people',
      where: { name: { contains: tag } },
      overrideAccess: true,
    })
    await payload.delete({
      collection: 'sources',
      where: { title: { contains: tag } },
      overrideAccess: true,
    })
  }

  afterAll(async () => {
    await deleteImported()
    await payload.delete({ collection: 'agents', id: agent.id, overrideAccess: true })
    await rm(root, { recursive: true, force: true })
  })

  it('reports a dry run without writing', async () => {
    const summary = await obsidian(false)

    expect(summary.people).toEqual({ ...zero, create: 2 })
    expect(summary.sources).toEqual({ ...zero, create: 2 })
    expect(summary.entries).toMatchObject({
      create: 5,
      update: 0,
      unchanged: 0,
      byKind: { reflection: 1, dream: 1, diary: 2, poem: 1 },
      needsReview: 1,
      skipped: { DIARY_EMPTY_BODY: 1, DIARY_EXCLUDED: 1, ENTRY_TRASHED: 0 },
    })
    expect(summary.warnings).toMatchObject({ CONTACT_NO_FRONTMATTER: 1, SOURCE_FIELD_DROPPED: 1 })
    expect(await importedEntries(true)).toEqual([])
    expect(await taggedPeople()).toEqual([])
  })

  it('applies the vault with Lexical bodies, resolved subjects and review flags', async () => {
    const summary = await obsidian(true)
    expect(summary.entries).toMatchObject({ create: 5 })

    const people = await taggedPeople()
    expect(people.map((person) => [person.name, person.reviewStatus]).sort()).toEqual(
      [
        [kasraName.replace(/^\p{M}+/u, ''), 'verified'],
        [linaName, 'verified'],
      ].sort(),
    )
    const sources = await taggedSources()
    expect(
      sources.map((source) => [source.type, source.needsReview, source.creator]).sort(),
    ).toEqual([
      ['book', false, 'Ada Writer'],
      ['film', false, 'Dir Tester'],
    ])

    const reflection = await entryByRef('obsidian:6- Diary/1901/1901-02-03.md')
    const children = reflection.body.root.children as Array<{
      type: string
      tag?: string
      children: Array<{ type: string }>
    }>
    expect(children.map((node) => node.tag ?? node.type)).toEqual([
      'h2',
      'h3',
      'paragraph',
      'paragraph',
      'ul',
      'quote',
    ])
    expect(children[2]?.children.map((node) => node.type)).toEqual([
      'text',
      'linebreak',
      'text',
      'text',
      'text',
      'link',
    ])
    expect(extractEntryText(reflection.body)).toBe(reflection.bodyText)
    expect(reflection.bodyText).toContain('سطر أول\nسطر ثان')
    expect(reflection).toMatchObject({
      title: `عنوان ${tag}`,
      kind: 'reflection',
      language: 'ar-eg',
      occurredAt: '1901-02-03T00:00:00.000Z',
      writtenAt: '1901-02-03T21:30:00.000Z',
      needsReview: false,
    })
    expect(reflection.processing?.contentFingerprint).toMatch(/^[0-9a-f]{64}$/)
    const subjectIds = (reflection.subjects ?? []).map(
      (subject) => `${subject.relationTo}:${subject.value}`,
    )
    expect(subjectIds.sort()).toEqual(
      [
        ...people.map((person) => `people:${person.id}`),
        ...sources
          .filter((source) => source.type === 'book')
          .map((source) => `sources:${source.id}`),
      ].sort(),
    )

    expect(await entryByRef('obsidian:6- Diary/1901/1901-02-04.md')).toMatchObject({
      kind: 'dream',
      needsReview: true,
    })
    expect(await entryByRef('obsidian:6- Diary/1901/1901-02-03.en.md')).toMatchObject({
      language: 'en',
      kind: 'diary',
    })
    expect(await entryByRef('obsidian:6- Diary/1901/4-5-1901.md')).toMatchObject({
      occurredAt: '1901-05-04T00:00:00.000Z',
    })
    const poem = await entryByRef('obsidian:6- Diary/1901/1901-02-06.md')
    expect(poem.kind).toBe('poem')
    expect(poem.bodyText).toBe('قصيدة\nبيت ثان\nمقطع ثان')
    const stanzas = poem.body.root.children as Array<{ children: Array<{ type: string }> }>
    expect(stanzas.map((stanza) => stanza.children.map((node) => node.type))).toEqual([
      ['text', 'linebreak', 'text'],
      ['text'],
    ])
    expect((await importedEntries(true)).map((entry) => entry.processing?.importRef)).not.toContain(
      'obsidian:6- Diary/1901/1901-02-07.md',
    )
  })

  it('applies the timeline bundle with a confirmed life event and correspondence', async () => {
    const dry = await timeline(false)
    expect(dry.entries).toMatchObject({ create: 2, byKind: { correspondence: 1, diary: 1 } })
    expect(dry.lifeEvents).toEqual({ ...zero, create: 1 })

    await timeline(true)
    const letter = await entryByRef(letterRef)
    expect(letter).toMatchObject({
      kind: 'correspondence',
      writtenAt: '1902-03-04T08:30:00.000Z',
      correspondence: { sender: 'a', recipient: 'b', direction: 'inbound' },
    })
    expect(letter.bodyText).toBe('سطر أول\nسطر ثان\nhttps://example.com/letter')
    const lina = (await taggedPeople()).find((person) => person.name === linaName)
    expect(letter.subjects).toEqual([{ relationTo: 'people', value: lina?.id }])
    const { docs } = await payload.find({
      collection: 'life-events',
      where: { importRef: { equals: eventRef } },
      overrideAccess: true,
      depth: 0,
    })
    expect(docs[0]).toMatchObject({ status: 'confirmed', sourceEntries: [letter.id] })
  })

  it('stores the unique importRef index and hides importRef and body from agents', async () => {
    const index = await payload.db.pool.query<{ indexdef: string }>(
      "SELECT indexdef FROM pg_indexes WHERE indexname = 'life_events_import_ref_idx'",
    )
    expect(index.rows[0]?.indexdef).toMatch(/^CREATE UNIQUE INDEX/)

    const letter = await entryByRef(letterRef)
    const asAgent = { user: agent, overrideAccess: false, depth: 0 } as const
    const seen = await payload.findByID({ collection: 'entries', id: letter.id, ...asAgent })
    expect(seen.correspondence?.direction).toBe('inbound')
    expect(seen.bodyText).toContain('سطر أول')
    expect('body' in seen).toBe(false)
    expect('importRef' in (seen.processing ?? {})).toBe(false)

    const event = await payload.create({
      collection: 'life-events',
      data: { title: `agent event ${tag}`, importRef: `agent:${tag}`, status: 'confirmed' },
      ...asAgent,
    })
    expect(event.importRef ?? null).toBeNull()
    expect(event.status).toBe('proposed')
    const found = await payload.findByID({ collection: 'life-events', id: event.id, ...asAgent })
    expect('importRef' in found).toBe(false)
  })

  it('writes nothing on a second apply of either importer', async () => {
    const before = await importedEntries(true)
    const versions = new Map(
      await Promise.all(
        before.map(async (entry) => [entry.id, await versionCount(entry.id)] as const),
      ),
    )

    const obsidianAgain = await obsidian(true)
    const timelineAgain = await timeline(true)

    expect(obsidianAgain.people).toEqual({ ...zero, unchanged: 2 })
    expect(obsidianAgain.sources).toEqual({ ...zero, unchanged: 2 })
    expect(obsidianAgain.entries).toMatchObject({ create: 0, update: 0, unchanged: 5 })
    expect(timelineAgain.entries).toMatchObject({ create: 0, update: 0, unchanged: 2 })
    expect(timelineAgain.lifeEvents).toEqual({ ...zero, unchanged: 1 })

    const after = await importedEntries(true)
    expect(after.map((entry) => [entry.id, entry.updatedAt])).toEqual(
      before.map((entry) => [entry.id, entry.updatedAt]),
    )
    for (const [id, count] of versions) expect(await versionCount(id)).toBe(count)
    expect([...versions.values()].every((count) => count === 1)).toBe(true)
  })

  it('updates only the edited entry and keeps review and processing state', async () => {
    const dream = await entryByRef('obsidian:6- Diary/1901/1901-02-04.md')
    await payload.update({
      collection: 'entries',
      id: dream.id,
      data: { needsReview: false, processing: { lastExtractedFingerprint: 'previous' } },
      overrideAccess: true,
      depth: 0,
    })
    const edited = await entryByRef('obsidian:6- Diary/1901/4-5-1901.md')
    await payload.update({
      collection: 'entries',
      id: edited.id,
      data: { needsReview: true, processing: { lastExtractedFingerprint: 'previous-edited' } },
      overrideAccess: true,
      depth: 0,
    })
    await write('6- Diary/1901/4-5-1901.md', 'Plain English day, edited')

    const summary = await obsidian(true)

    expect(summary.entries).toMatchObject({ create: 0, update: 1, unchanged: 4 })
    const updated = await entryByRef('obsidian:6- Diary/1901/4-5-1901.md')
    expect(updated.bodyText).toBe('Plain English day, edited')
    expect(updated.processing?.contentFingerprint).not.toBe(edited.processing?.contentFingerprint)
    expect(updated.processing?.importRef).toBe('obsidian:6- Diary/1901/4-5-1901.md')
    expect(updated.needsReview).toBe(true)
    expect(updated.processing?.lastExtractedFingerprint).toBe('previous-edited')
    const kept = await entryByRef('obsidian:6- Diary/1901/1901-02-04.md')
    expect(kept.needsReview).toBe(false)
    expect(kept.processing).toMatchObject({
      lastExtractedFingerprint: 'previous',
      importRef: 'obsidian:6- Diary/1901/1901-02-04.md',
    })
  })

  it('keeps Admin edits to a person note and a source creator and fills blank ones', async () => {
    const person = (await taggedPeople()).find(
      (doc) => doc.name === kasraName.replace(/^\p{M}+/u, ''),
    )
    const book = (await taggedSources()).find((doc) => doc.type === 'book')
    const admin = { overrideAccess: true, depth: 0 } as const
    const edit = async (notes: string, creator: string) => {
      await payload.update({
        collection: 'people',
        id: person?.id ?? 0,
        data: { notes },
        overrideAccess: true,
        depth: 0,
      })
      await payload.update({
        collection: 'sources',
        id: book?.id ?? 0,
        data: { creator },
        overrideAccess: true,
        depth: 0,
      })
    }
    const stored = async () => {
      const [owner, source] = [
        await payload.findByID({ collection: 'people', id: person?.id ?? 0, ...admin }),
        await payload.findByID({ collection: 'sources', id: book?.id ?? 0, ...admin }),
      ]
      return { notes: owner.notes, creator: source.creator }
    }

    await edit('edited note', 'Edited Creator')
    const kept = await obsidian(true)
    expect(kept.people).toEqual({ ...zero, unchanged: 2 })
    expect(kept.sources).toEqual({ ...zero, unchanged: 2 })
    expect(await stored()).toEqual({ notes: 'edited note', creator: 'Edited Creator' })

    await edit('  ', ' ')
    const filled = await obsidian(true)
    expect(filled.people).toEqual({ ...zero, update: 1, unchanged: 1 })
    expect(filled.sources).toEqual({ ...zero, update: 1, unchanged: 1 })
    expect(await stored()).toEqual({ notes: 'محادثة تجريبية', creator: 'Ada Writer' })
  })

  it('leaves a person alone when a name key matches several people', async () => {
    const lina = (await taggedPeople()).find((person) => person.name === linaName)
    const twin = await payload.create({
      collection: 'people',
      data: {
        name: `Twin ${tag}`,
        aliases: [{ value: linaName }],
        reviewStatus: 'verified',
        isRolePlaceholder: false,
      },
      overrideAccess: true,
      depth: 0,
    })
    const plan = {
      people: [{ name: linaName, aliases: ['Another alias'], notes: 'new notes' }],
      sources: [],
      entries: [],
      chapters: [],
      lifeEvents: [],
      warnings: {},
    } satisfies ImportPlanInput
    const read = async (id: number) =>
      payload.findByID({ collection: 'people', id, overrideAccess: true, depth: 0 })
    const [linaBefore, twinBefore] = [await read(lina?.id ?? 0), await read(twin.id)]

    try {
      const summary = await runImport(payload, plan, true)
      expect(summary.warnings).toMatchObject({ PERSON_AMBIGUOUS: 1 })
      expect(summary.people).toEqual({ ...zero, unchanged: 1 })
      expect(await read(lina?.id ?? 0)).toEqual(linaBefore)
      expect(await read(twin.id)).toEqual(twinBefore)
      await expect(obsidian(true)).rejects.toThrow('subject names resolve')
    } finally {
      await payload.delete({ collection: 'people', id: twin.id, overrideAccess: true })
    }
  })

  it('writes an empty correspondence field once and then leaves the entry alone', async () => {
    const plan = await timelineImportPlan({ importer: 'timeline', apply: true, bundle: bundlePath })
    const [letter] = plan.entries
    const blank = {
      ...plan,
      people: [],
      lifeEvents: [],
      entries: [
        {
          ...letter!,
          importRef: `blank:${tag}`,
          correspondence: { sender: '', recipient: 'b', threadRef: '', direction: 'inbound' },
        },
      ],
    } satisfies ImportPlanInput

    expect((await runImport(payload, blank, true)).entries).toMatchObject({ create: 1 })
    const again = await runImport(payload, blank, true)

    expect(again.entries).toMatchObject({ create: 0, update: 0, unchanged: 1 })
    expect((await entryByRef(`blank:${tag}`)).correspondence).toMatchObject({
      sender: null,
      threadRef: null,
    })
  })

  it('never recreates a trashed entry or reopens a dismissed life event', async () => {
    const trashed = await entryByRef('obsidian:6- Diary/1901/1901-02-03.en.md')
    await payload.update({
      collection: 'entries',
      id: trashed.id,
      data: { deletedAt: new Date().toISOString() },
      trash: true,
      overrideAccess: true,
      depth: 0,
    })
    const { docs } = await payload.find({
      collection: 'life-events',
      where: { importRef: { equals: eventRef } },
      overrideAccess: true,
      depth: 0,
    })
    await payload.update({
      collection: 'life-events',
      id: docs[0]?.id ?? 0,
      data: { status: 'dismissed' },
      overrideAccess: true,
      depth: 0,
    })
    const live = (await importedEntries()).length

    const summary = await obsidian(true)
    await timeline(true)

    expect(summary.entries).toMatchObject({ create: 0, update: 0, skipped: { ENTRY_TRASHED: 1 } })
    expect((await importedEntries()).length).toBe(live)
    const event = await payload.findByID({
      collection: 'life-events',
      id: docs[0]?.id ?? 0,
      overrideAccess: true,
      depth: 0,
    })
    expect(event.status).toBe('dismissed')
  })

  it('rolls everything back when a write fails midway', async () => {
    const plan = await timelineImportPlan({ importer: 'timeline', apply: true, bundle: bundlePath })
    const refs = [`rollback:${tag}:a`, `rollback:${tag}:b`]
    const [first] = plan.entries
    const failing = {
      ...plan,
      people: [{ name: `Rollback ${tag}`, aliases: [], notes: null }],
      entries: refs.map((importRef) => ({ ...first!, importRef })),
      lifeEvents: [
        {
          ...plan.lifeEvents[0]!,
          importRef: `rollback:${tag}:e`,
          occurredAt: '1901-02-30T00:00:00.000Z',
          sourceEntryImportRefs: refs.slice(0, 1),
        },
      ],
    } satisfies ImportPlanInput

    const error = await runImport(payload, failing, true).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ValidationError)
    const leftovers = await payload.find({
      collection: 'entries',
      where: { 'processing.importRef': { like: `rollback:${tag}` } },
      trash: true,
      overrideAccess: true,
      depth: 0,
    })
    expect(leftovers.totalDocs).toBe(0)
    expect((await taggedPeople()).filter((person) => person.name.startsWith('Rollback'))).toEqual(
      [],
    )
    const events = await payload.find({
      collection: 'life-events',
      where: { importRef: { like: `rollback:${tag}` } },
      overrideAccess: true,
      depth: 0,
    })
    expect(events.totalDocs).toBe(0)
  })

  it('refuses a bundle person who is not in the archive before any entry is written', async () => {
    const plan = await timelineImportPlan({ importer: 'timeline', apply: true, bundle: bundlePath })
    const [first] = plan.entries
    const orphan = {
      ...plan,
      entries: [
        {
          ...first!,
          importRef: `orphan:${tag}`,
          subjects: [{ relationTo: 'people' as const, key: `nobody ${tag}` }],
        },
      ],
      lifeEvents: [],
    }

    await expect(runImport(payload, orphan, true)).rejects.toThrow('subject names resolve')
    const found: Entry[] = (
      await payload.find({
        collection: 'entries',
        where: { 'processing.importRef': { equals: `orphan:${tag}` } },
        trash: true,
        overrideAccess: true,
        depth: 0,
      })
    ).docs
    expect(found).toEqual([])
  })
})
