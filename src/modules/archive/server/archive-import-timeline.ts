import { sql } from '@payloadcms/db-postgres'

import type { Entry, LifeEvent } from '@/payload-types'
import { inSequence } from '@/shared/lib/in-sequence'

import { txRows } from '../collections/mcp/db'
import { linksTo, relationId } from '../model/entry-links'
import {
  ImportInputError,
  ImportStateError,
  type ChapterDraft,
  type ImportPlanInput,
  type LifeEventDraft,
} from '../model/import-plan'
import type { PeopleMatcher } from '../model/people-matcher'
import { mergeChapters } from '../model/timeline-bundle'
import type { AliasAudit } from './archive-import-audit'
import {
  callOptions,
  emptyCounts,
  findAll,
  instantOf,
  sameSet,
  type ImportContext,
  type SyncCounts,
} from './archive-import-context'
import { entriesByRef } from './archive-import-entry-identity'
import { checkStoredMessages, legacyBodies } from './archive-import-messages'

type Ref = number | string

type ChapterRow = { label: string; startDate: string; endDate?: string | null }

const rowsKey = (rows: ChapterRow[]) =>
  JSON.stringify(rows.map((row) => [row.label, instantOf(row.startDate), instantOf(row.endDate)]))

/** Sets the life-profile chapters from the bundle: matched by label (row id kept), new ones appended, none removed, birth date untouched. */
export const syncChapters = async (context: ImportContext, drafts: ChapterDraft[]) => {
  if (drafts.length === 0) return emptyCounts()
  const profile = await context.payload.findGlobal({
    slug: 'archive-profile',
    ...callOptions(context),
  })
  const existing = profile.chapters ?? []
  const { rows, ...counts } = mergeChapters(existing, drafts)
  if (context.apply && rowsKey(existing) !== rowsKey(rows)) {
    await context.payload.updateGlobal({
      slug: 'archive-profile',
      data: { chapters: rows },
      ...callOptions(context),
    })
  }
  return counts satisfies SyncCounts
}

const replacements = (plan: ImportPlanInput) => {
  const threads = new Map<string, string>()
  for (const draft of plan.entries) {
    if (draft.kind !== 'correspondence') continue
    const { threadRef, messages } = draft.correspondence
    if (threadRef !== draft.importRef || draft.correspondence.channel !== 'email') {
      throw new ImportInputError('replacement thread has a different identity')
    }
    for (const { externalId } of messages) {
      if (threads.has(externalId)) throw new ImportInputError('duplicate message reference')
      threads.set(externalId, threadRef)
    }
  }
  if (
    threads.size !== plan.retiredEntryRefs.length ||
    !sameSet([...threads.keys()], plan.retiredEntryRefs)
  ) {
    throw new ImportInputError('each retired entry needs a replacement message')
  }
  return threads
}

const checkIncomingLinks = async (
  context: ImportContext,
  targets: Map<number, string>,
  drafts: LifeEventDraft[],
) => {
  const ids = [...targets.keys()]
  const count = async (collection: 'mentions' | 'creative-seeds', field: string) =>
    (
      await context.payload.count({
        collection,
        where: { [field]: { in: ids } },
        trash: true,
        ...callOptions(context),
      })
    ).totalDocs
  if (await count('mentions', 'entry'))
    throw new ImportStateError('superseded correspondence entries have mentions')
  if (await count('creative-seeds', 'riffs'))
    throw new ImportStateError('a creative seed cites superseded correspondence')
  const events = await findAll(context, 'life-events', { sourceEntries: { in: ids } })
  const planned = new Set(drafts.map((draft) => draft.importRef))
  if (events.some((event) => !event.importRef || !planned.has(event.importRef))) {
    throw new ImportStateError('a life event citation would be lost')
  }
  const { docs } = await context.payload.find({
    collection: 'entries',
    select: { body: true },
    pagination: false,
    trash: true,
    where: { kind: { not_equals: 'correspondence' } },
    ...callOptions(context),
  })
  if (docs.some((doc) => ids.some((id) => linksTo(doc.body, 'entries', id)))) {
    throw new ImportStateError('an entry links to superseded correspondence')
  }
}

const replacementFor = (row: Entry, ref: string, thread: string | undefined) => {
  const { channel, threadRef, messages } = row.correspondence ?? {}
  if (
    !thread ||
    row.kind !== 'correspondence' ||
    channel !== 'email' ||
    threadRef !== thread ||
    messages?.length !== 1 ||
    messages[0]!.externalId !== ref
  ) {
    throw new ImportStateError('entry does not match the legacy correspondence message')
  }
  return thread
}

/** Check incoming references before any entry can be rewritten by the import. */
export const planRetirement = async (context: ImportContext, plan: ImportPlanInput) => {
  const threads = replacements(plan)
  if (threads.size && context.req) {
    await txRows(
      context.req,
      sql`SELECT id FROM entries WHERE processing_import_ref IN ${plan.retiredEntryRefs} ORDER BY id FOR UPDATE`,
    )
  }
  const stored = await entriesByRef(context, plan.retiredEntryRefs)
  const rows = [...stored.values()]
  const destinations = await checkStoredMessages(context, threads, rows)
  const targets = new Map<number, string>()
  for (const [ref, row] of stored) {
    targets.set(row.id, replacementFor(row, ref, threads.get(ref)))
  }
  if (targets.size) await checkIncomingLinks(context, targets, plan.lifeEvents)
  return { stored: await legacyBodies(context, stored), targets, destinations }
}

/** Trash only single-message predecessors after all replacement threads and citations have synced. */
export const retireEntries = async (
  context: ImportContext,
  { stored, destinations }: Awaited<ReturnType<typeof planRetirement>>,
  entryIds: Map<string, Ref>,
) => {
  for (const ref of destinations) {
    if (!entryIds.has(ref)) throw new ImportStateError('replacement thread was not stored')
  }
  const live = [...stored.values()].filter((row) => !row.deletedAt)
  if (context.apply) {
    await inSequence(live, (row) =>
      context.payload.update({
        collection: 'entries',
        id: row.id,
        data: { deletedAt: new Date().toISOString() },
        ...callOptions(context),
      }),
    )
  }
  return { retired: live.length, alreadyRetired: stored.size - live.length }
}

const entryIdsOf = (draft: LifeEventDraft, entryIds: Map<string, number | string>) =>
  draft.sourceEntryImportRefs.map((ref) => {
    const id = entryIds.get(ref)
    if (id === undefined)
      throw new ImportInputError('a life event cites an entry that was not stored')
    return id
  })

const idsOf = (docs: LifeEvent['people'] | LifeEvent['sourceEntries']) =>
  (docs ?? []).map((doc) => relationId(doc)!)

const differs = (
  stored: LifeEvent,
  draft: LifeEventDraft,
  wanted: { sourceEntries: Ref[]; people: Ref[] },
) =>
  [
    stored.title !== draft.title,
    stored.datePrecision !== draft.datePrecision,
    instantOf(stored.occurredAt) !== instantOf(draft.occurredAt),
    !sameSet(idsOf(stored.sourceEntries), wanted.sourceEntries),
    !sameSet(idsOf(stored.people), wanted.people),
  ].some(Boolean)

const union = (first: Ref[], second: Ref[]) => [...new Set([...first, ...second])]

type LifeEventState = {
  entryIds: Map<string, Ref>
  targets: Map<number, string>
  matcher: PeopleMatcher
  peopleByRef: Map<string, Ref[]>
  audit: AliasAudit
}

const checkCitations = (
  existing: LifeEvent | undefined,
  sources: Ref[],
  { targets, entryIds }: LifeEventState,
) => {
  const preserved = new Set(sources)
  for (const source of existing?.sourceEntries ?? []) {
    const id = typeof source === 'number' ? source : source.id
    const ref = targets.get(id)
    const replacement = ref === undefined ? id : entryIds.get(ref)
    if (replacement === undefined || !preserved.has(replacement)) {
      throw new ImportStateError('a life event citation would be lost')
    }
  }
}

/**
 * Creates one confirmed life event per draft, keyed by `importRef`, and rewrites title, date and source entries when they differ.
 * `status` and date provenance are never touched after create, so a dismissed event stays dismissed; `people` only grows.
 * An event's people are the ones its title names and the senders and subjects of the threads it cites.
 */
export const syncLifeEvents = async (
  context: ImportContext,
  drafts: LifeEventDraft[],
  state: LifeEventState,
) => {
  const { entryIds, matcher, peopleByRef, audit } = state
  const refs = drafts.map((draft) => draft.importRef)
  if (refs.length && context.req) {
    await txRows(
      context.req,
      sql`SELECT id FROM life_events WHERE import_ref IN ${refs} ORDER BY id FOR UPDATE`,
    )
  }
  const stored = new Map(
    (
      await findAll(context, 'life-events', {
        importRef: { in: refs },
      })
    ).map((event) => [event.importRef, event]),
  )
  const counts = emptyCounts()
  await inSequence(drafts, async (draft) => {
    const sourceEntries = entryIdsOf(draft, entryIds)
    const hits = matcher.matchText(draft.title)
    const wantedPeople = union(
      hits.map(({ personId }) => personId),
      draft.sourceEntryImportRefs.flatMap((ref) => peopleByRef.get(ref) ?? []),
    )
    const existing = stored.get(draft.importRef)
    checkCitations(existing, sourceEntries, state)
    const people = union(idsOf(existing?.people), wantedPeople)
    audit.lifeEvent(hits, people.length - (existing?.people ?? []).length)
    const data = {
      title: draft.title,
      occurredAt: draft.occurredAt,
      datePrecision: draft.datePrecision,
      sourceEntries: sourceEntries as number[],
      people: people as number[],
    }
    if (!existing) {
      counts.create++
      if (context.apply) {
        await context.payload.create({
          collection: 'life-events',
          data: { ...data, importRef: draft.importRef, status: 'confirmed' },
          ...callOptions(context),
        })
      }
    } else if (!differs(existing, draft, { sourceEntries, people })) counts.unchanged++
    else {
      counts.update++
      if (context.apply) {
        await context.payload.update({
          collection: 'life-events',
          id: existing.id,
          data,
          ...callOptions(context),
        })
      }
    }
  })
  return counts satisfies SyncCounts
}
