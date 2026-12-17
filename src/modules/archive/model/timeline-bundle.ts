import { z } from 'zod'

import { datePrecisions, entryKinds, languages, messageDirections } from './archive-options'
import { nameKey } from './obsidian-links'
import { normalizeEntryText } from './entry-text'
import { prepareObsidianMarkdown } from './obsidian-markdown'
import {
  mergeWarnings,
  type ChapterDraft,
  type EntryDraft,
  type ImportPlanInput,
  type MessageDraft,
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
      threadRef: reference.regex(/^gmail:thread:[a-f0-9]+$/i),
      direction: z.enum(messageDirections),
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

type BundleEntry = {
  importRef: string
  kind: string
  correspondence: {
    sender: string
    recipient: string
    threadRef: string
    direction: string
  } | null
  writtenAt: string | null
}

const threadIssues = (entries: BundleEntry[], refs: Set<string>) =>
  entries.flatMap(({ importRef, kind, correspondence, writtenAt }) => {
    if (correspondence === null || kind !== 'correspondence') return []
    return [
      ...(!/^gmail:msg:[a-f0-9]+$/i.test(importRef) ? ['invalid Gmail message reference'] : []),
      ...(writtenAt === null ? ['correspondence needs a threadRef and a writtenAt'] : []),
      ...(correspondence.direction === 'inbound' && nameKey(correspondence.sender) === ''
        ? ['an inbound message needs a sender']
        : []),
      ...(refs.has(correspondence.threadRef)
        ? ['thread reference collides with an entry importRef']
        : []),
    ]
  })

const consistencyIssues = (bundle: {
  chapters: Array<{ label: string }>
  entries: BundleEntry[]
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
    ...threadIssues(bundle.entries, refs),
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

type BundleEntryDraft = TimelineBundle['entries'][number]
type Message = BundleEntryDraft & {
  correspondence: NonNullable<BundleEntryDraft['correspondence']>
}

const instantMs = (value: string | null) => new Date(value ?? 0).getTime()

const byWrittenAt = (a: Message, b: Message) =>
  instantMs(a.writtenAt) - instantMs(b.writtenAt) || (a.importRef < b.importRef ? -1 : 1)

const subjectKeysOf = (names: string[]) =>
  [...new Set(names.map((name) => nameKey(name)).filter((key) => key !== ''))].map((key) => ({
    relationTo: 'people' as const,
    key,
  }))

const counterpartName = ({ correspondence }: Message) =>
  correspondence.direction === 'inbound' ? correspondence.sender : correspondence.recipient

const messageDraft = ({ correspondence, writtenAt, bodyMarkdown, importRef }: Message) => {
  const base = {
    sentAt: new Date(writtenAt ?? 0).toISOString(),
    body: normalizeEntryText(bodyMarkdown),
    externalId: importRef,
  }
  return correspondence.direction === 'inbound'
    ? ({
        ...base,
        direction: 'inbound',
        fromKey: nameKey(correspondence.sender),
      } satisfies MessageDraft)
    : ({ ...base, direction: 'outbound', fromKey: null } satisfies MessageDraft)
}

const threadDraft = (threadRef: string, group: Message[]) => {
  const [first, ...rest] = [...group].sort(byWrittenAt)
  const sorted = [first!, ...rest]
  const last = sorted.at(-1)!
  return {
    importRef: threadRef,
    kind: 'correspondence',
    title: first!.title,
    language:
      new Set(sorted.map((message) => message.language)).size === 1 ? first!.language : 'mixed',
    occurredAt: day(first!.occurredAt),
    datePrecision: first!.datePrecision,
    writtenAt: new Date(last.writtenAt ?? 0).toISOString(),
    needsReview: false,
    subjects: subjectKeysOf(
      sorted.flatMap((message) => [...message.subjectPeopleNames, counterpartName(message)]),
    ),
    correspondence: {
      channel: 'email',
      threadRef,
      messages: sorted.map(messageDraft),
    },
  } satisfies EntryDraft
}

const isMessage = (entry: BundleEntryDraft): entry is Message =>
  entry.kind === 'correspondence' && entry.correspondence !== null

/** The import plan of a validated bundle; people are named by key and resolved against the database, and the messages of a thread become one entry. */
export const timelinePlan = (bundle: TimelineBundle) => {
  const warnings: Warnings = {}
  const messages = bundle.entries.filter(isMessage)
  const threads = new Map<string, Message[]>()
  for (const message of messages) {
    const ref = message.correspondence.threadRef
    threads.set(ref, [...(threads.get(ref) ?? []), message])
  }
  const threadOf = new Map(
    messages.map((message) => [message.importRef, message.correspondence.threadRef] as const),
  )
  const diary = bundle.entries
    .filter((entry) => !isMessage(entry))
    .map((entry) => {
      const prepared = prepareObsidianMarkdown(entry.bodyMarkdown)
      mergeWarnings(warnings, prepared.warnings)
      return {
        importRef: entry.importRef,
        title: entry.title,
        kind: entry.kind as Exclude<EntryDraft['kind'], 'correspondence'>,
        language: entry.language,
        occurredAt: day(entry.occurredAt),
        datePrecision: entry.datePrecision,
        writtenAt: entry.writtenAt === null ? null : new Date(entry.writtenAt).toISOString(),
        needsReview: false,
        blocks: prepared.blocks,
        subjects: subjectKeysOf(entry.subjectPeopleNames),
        links: prepared.targetKeys.map(() => null),
      } satisfies EntryDraft
    })
  return {
    people: [],
    sources: [],
    entries: [...diary, ...[...threads].map(([threadRef, group]) => threadDraft(threadRef, group))],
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
      sourceEntryImportRefs: [
        ...new Set(event.sourceEntryImportRefs.map((ref) => threadOf.get(ref) ?? ref)),
      ],
    })),
    retiredEntryRefs: [...threadOf.keys()],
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
