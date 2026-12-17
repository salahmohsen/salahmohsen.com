import type { LifeEvent } from '@/payload-types'

import { ImportInputError, type ChapterDraft, type LifeEventDraft } from '../model/import-plan'
import { mergeChapters } from '../model/timeline-bundle'
import {
  callOptions,
  emptyCounts,
  findAll,
  inSequence,
  instantOf,
  sameSet,
  type ImportContext,
  type SyncCounts,
} from './archive-import-context'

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

const differs = (stored: LifeEvent, draft: LifeEventDraft, sourceEntries: Array<number | string>) =>
  [
    stored.title !== draft.title,
    stored.datePrecision !== draft.datePrecision,
    instantOf(stored.occurredAt) !== instantOf(draft.occurredAt),
    !sameSet(
      (stored.sourceEntries ?? []).map((entry) => (typeof entry === 'object' ? entry.id : entry)),
      sourceEntries,
    ),
  ].some(Boolean)

/**
 * Creates one confirmed life event per draft, keyed by `importRef`, and rewrites title, date and source entries when they differ.
 * `status`, `people` and date provenance are never touched after create, so a dismissed event stays dismissed.
 */
export const syncLifeEvents = async (
  context: ImportContext,
  drafts: LifeEventDraft[],
  entryIds: Map<string, number | string>,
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
    const data = {
      title: draft.title,
      occurredAt: draft.occurredAt,
      datePrecision: draft.datePrecision,
      sourceEntries: sourceEntries as number[],
    }
    const existing = stored.get(draft.importRef)
    if (!existing) {
      counts.create++
      if (context.apply) {
        await context.payload.create({
          collection: 'life-events',
          data: { ...data, importRef: draft.importRef, status: 'confirmed' },
          ...callOptions(context),
        })
      }
    } else if (!differs(existing, draft, sourceEntries)) counts.unchanged++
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
