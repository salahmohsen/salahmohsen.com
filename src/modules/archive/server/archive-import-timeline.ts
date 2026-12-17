import type { LifeEvent } from '@/payload-types'
import { inSequence } from '@/shared/lib/in-sequence'

import { relationId } from '../model/entry-links'
import {
  ImportInputError,
  ImportStateError,
  type ChapterDraft,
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

/**
 * Moves the entries named by `refs` to the trash, the ones a thread entry replaces; an entry already in the trash counts as retired.
 * Refuses, before moving any, when evidence points at one of them.
 */
export const retireEntries = async (context: ImportContext, refs: string[]) => {
  if (refs.length === 0) return { retired: 0, alreadyRetired: 0 }
  const rows = await findAll(context, 'entries', { 'processing.importRef': { in: refs } })
  const live = rows.filter((row) => !row.deletedAt)
  if (live.length > 0) {
    const { totalDocs } = await context.payload.count({
      collection: 'mentions',
      where: { entry: { in: live.map((row) => row.id) } },
      ...callOptions(context),
    })
    if (totalDocs > 0) throw new ImportStateError('superseded correspondence entries have mentions')
  }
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
  return { retired: live.length, alreadyRetired: rows.length - live.length }
}

const entryIdsOf = (
  context: ImportContext,
  draft: LifeEventDraft,
  entryIds: Map<string, number | string>,
) =>
  draft.sourceEntryImportRefs.map((ref) => {
    const id = entryIds.get(ref) ?? (context.apply ? undefined : `new:${ref}`)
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

/** What life-event sync reads from the entries step: the people matcher, the people of each thread, and the audit it reports to. */
export type LifeEventPeople = {
  matcher: PeopleMatcher
  peopleByRef: Map<string, Ref[]>
  audit: AliasAudit
}

/**
 * Creates one confirmed life event per draft, keyed by `importRef`, and rewrites title, date and source entries when they differ.
 * `status` and date provenance are never touched after create, so a dismissed event stays dismissed; `people` only grows.
 * An event's people are the ones its title names and the senders and subjects of the threads it cites.
 */
export const syncLifeEvents = async (
  context: ImportContext,
  drafts: LifeEventDraft[],
  entryIds: Map<string, number | string>,
  { matcher, peopleByRef, audit }: LifeEventPeople,
) => {
  const stored = new Map(
    (
      await findAll(context, 'life-events', {
        importRef: { in: drafts.map((draft) => draft.importRef) },
      })
    ).map((event) => [event.importRef, event]),
  )
  const counts = emptyCounts()
  await inSequence(drafts, async (draft) => {
    const sourceEntries = entryIdsOf(context, draft, entryIds)
    const hits = matcher.matchText(draft.title)
    const wantedPeople = union(
      hits.map(({ personId }) => personId),
      draft.sourceEntryImportRefs.flatMap((ref) => peopleByRef.get(ref) ?? []),
    )
    const existing = stored.get(draft.importRef)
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
