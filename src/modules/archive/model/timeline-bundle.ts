import { z } from 'zod'

import { correspondenceDirections, datePrecisions, entryKinds, languages } from './archive-options'
import { nameKey } from './obsidian-links'
import { prepareObsidianMarkdown } from './obsidian-markdown'
import {
  mergeWarnings,
  type ChapterDraft,
  type ImportPlanInput,
  type Warnings,
} from './import-plan'

const dayPattern = /^\d{4}-\d{2}-\d{2}$/

const isRealDay = (value: string) => {
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}

const isoDay = z.string().regex(dayPattern).refine(isRealDay, 'not a real calendar day')
const instant = z.union([isoDay, z.iso.datetime({ offset: true })])
const reference = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .refine((value) => !/\s/.test(value), 'must not contain whitespace')
const requiredText = z.string().trim().min(1)

const duplicates = (values: string[]) => values.filter((value, at) => values.indexOf(value) !== at)

const entrySchema = z.strictObject({
  importRef: reference,
  kind: z.enum(entryKinds),
  title: requiredText,
  bodyMarkdown: requiredText,
  language: z.enum(languages),
  datePrecision: z.enum(datePrecisions),
  occurredAt: isoDay,
  writtenAt: instant.nullable(),
  subjectPeopleNames: z.array(requiredText),
  correspondence: z
    .strictObject({
      sender: z.string(),
      recipient: z.string(),
      threadRef: z.string().nullable(),
      direction: z.enum(correspondenceDirections),
    })
    .nullable(),
})

const chapterSchema = z
  .strictObject({ label: requiredText, startDate: isoDay, endDate: isoDay.nullable() })
  .refine(({ startDate, endDate }) => endDate === null || endDate >= startDate, {
    message: 'chapter ends before it starts',
  })

const lifeEventSchema = z.strictObject({
  importRef: reference,
  title: requiredText,
  occurredAt: isoDay,
  datePrecision: z.enum(datePrecisions),
  status: z.literal('confirmed'),
  sourceEntryImportRefs: z.array(z.string()),
})

const consistencyIssues = (bundle: {
  chapters: Array<{ label: string }>
  entries: Array<{ importRef: string; kind: string; correspondence: unknown }>
  lifeEvents: Array<{ importRef: string; sourceEntryImportRefs: string[] }>
}) => {
  const refs = new Set(bundle.entries.map((entry) => entry.importRef))
  return [
    ...duplicates(bundle.entries.map((entry) => entry.importRef)).map(
      () => 'duplicate entry importRef',
    ),
    ...duplicates(bundle.lifeEvents.map((event) => event.importRef)).map(
      () => 'duplicate life event importRef',
    ),
    ...duplicates(bundle.chapters.map((chapter) => nameKey(chapter.label))).map(
      () => 'duplicate chapter label',
    ),
    ...bundle.entries
      .filter((entry) => (entry.correspondence !== null) !== (entry.kind === 'correspondence'))
      .map(() => 'correspondence must be present exactly when kind is correspondence'),
    ...bundle.lifeEvents
      .flatMap((event) => event.sourceEntryImportRefs)
      .filter((ref) => !refs.has(ref))
      .map(() => 'life event source does not name a bundle entry'),
  ]
}

/** Schema of the approved timeline bundle, version 1. */
export const timelineBundleSchema = z
  .strictObject({
    version: z.literal(1),
    generatedAt: z.iso.datetime({ offset: true }),
    chapters: z.array(chapterSchema),
    entries: z.array(entrySchema),
    lifeEvents: z.array(lifeEventSchema),
  })
  .superRefine((bundle, context) => {
    for (const message of consistencyIssues(bundle)) context.addIssue({ code: 'custom', message })
  })

export type TimelineBundle = z.infer<typeof timelineBundleSchema>

const day = (value: string) => `${value}T00:00:00.000Z`

/** The import plan of a validated bundle; people are named by key and resolved against the database. */
export const timelinePlan = (bundle: TimelineBundle) => {
  const warnings: Warnings = {}
  const entries = bundle.entries.map((entry) => {
    const prepared = prepareObsidianMarkdown(entry.bodyMarkdown)
    mergeWarnings(warnings, prepared.warnings)
    return {
      importRef: entry.importRef,
      title: entry.title,
      kind: entry.kind,
      language: entry.language,
      occurredAt: day(entry.occurredAt),
      datePrecision: entry.datePrecision,
      writtenAt: entry.writtenAt === null ? null : new Date(entry.writtenAt).toISOString(),
      needsReview: false,
      blocks: prepared.blocks,
      subjects: [...new Set(entry.subjectPeopleNames.map((name) => nameKey(name)))].map((key) => ({
        relationTo: 'people' as const,
        key,
      })),
      correspondence: entry.correspondence,
    }
  })
  return {
    people: [],
    sources: [],
    entries,
    chapters: bundle.chapters.map((chapter) => ({
      label: chapter.label,
      startDate: day(chapter.startDate),
      endDate: chapter.endDate === null ? null : day(chapter.endDate),
    })),
    lifeEvents: bundle.lifeEvents.map((event) => ({
      importRef: event.importRef,
      title: event.title,
      occurredAt: day(event.occurredAt),
      datePrecision: event.datePrecision,
      sourceEntryImportRefs: event.sourceEntryImportRefs,
    })),
    warnings,
  } satisfies ImportPlanInput
}

type ChapterRow = { id?: string | null; label: string; startDate: string; endDate?: string | null }

const byStart = (a: { startDate: string }, b: { startDate: string }) =>
  new Date(a.startDate).getTime() - new Date(b.startDate).getTime()

const sameInstant = (a: string | null | undefined, b: string | null | undefined) =>
  (a ? new Date(a).getTime() : null) === (b ? new Date(b).getTime() : null)

/**
 * Existing chapter rows with the bundle's dates applied by label (row ids kept), unmatched bundle chapters appended, sorted by start.
 * `create`, `update` and `unchanged` count the bundle chapters by what happened to their row.
 */
export const mergeChapters = (existing: ChapterRow[], drafts: ChapterDraft[]) => {
  const rows = existing.map((row) => ({ ...row }))
  const counts = { create: 0, update: 0, unchanged: 0 }
  for (const draft of drafts) {
    const row = rows.find((candidate) => nameKey(candidate.label) === nameKey(draft.label))
    if (!row) {
      rows.push({ ...draft })
      counts.create++
    } else if (
      sameInstant(row.startDate, draft.startDate) &&
      sameInstant(row.endDate, draft.endDate)
    ) {
      counts.unchanged++
    } else {
      Object.assign(row, { startDate: draft.startDate, endDate: draft.endDate })
      counts.update++
    }
  }
  return { rows: rows.sort(byStart), ...counts }
}
