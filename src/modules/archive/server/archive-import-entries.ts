import type { Entry } from '@/payload-types'

import { hasEntryTextContent } from '../model/entry-text'
import {
  addWarning,
  ImportInputError,
  ImportStateError,
  type EntryDraft,
  type Warnings,
} from '../model/import-plan'
import type { SubjectIds } from './archive-import-actors'
import { bodyKey } from './archive-import-body'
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

type EntrySubject = { relationTo: 'people' | 'sources'; value: number }

const subjectKeys = (subjects: Array<{ relationTo: string; value: unknown }> | null | undefined) =>
  (subjects ?? []).map((subject) => {
    const { value } = subject
    return `${subject.relationTo}:${typeof value === 'object' && value !== null ? (value as { id: number }).id : String(value)}`
  })

const text = (value: string | null | undefined) => (value === '' ? null : (value ?? null))

const wantedCorrespondence = (draft: EntryDraft['correspondence']) => ({
  sender: text(draft?.sender),
  recipient: text(draft?.recipient),
  threadRef: text(draft?.threadRef),
  direction: draft?.direction ?? null,
})

const correspondenceDiffers = (
  stored: NonNullable<Entry['correspondence']>,
  wanted: ReturnType<typeof wantedCorrespondence>,
) =>
  text(stored.sender) !== wanted.sender ||
  text(stored.recipient) !== wanted.recipient ||
  text(stored.threadRef) !== wanted.threadRef ||
  (stored.direction ?? null) !== wanted.direction

const changed = (
  stored: Entry,
  draft: EntryDraft,
  owned: { body: unknown; subjects: Array<{ relationTo: string; value: unknown }> },
) =>
  [
    stored.title !== draft.title,
    stored.kind !== draft.kind,
    stored.language !== draft.language,
    stored.datePrecision !== draft.datePrecision,
    instantOf(stored.occurredAt) !== instantOf(draft.occurredAt),
    instantOf(stored.writtenAt) !== instantOf(draft.writtenAt),
    correspondenceDiffers(stored.correspondence ?? {}, wantedCorrespondence(draft.correspondence)),
    bodyKey(stored.body) !== bodyKey(owned.body),
    !sameSet(subjectKeys(stored.subjects), subjectKeys(owned.subjects)),
  ].some(Boolean)

const resolveSubjects = (draft: EntryDraft, ids: SubjectIds, warnings: Warnings) => {
  const resolved = draft.subjects.map((subject) => ({
    relationTo: subject.relationTo,
    value: ids.get(`${subject.relationTo}:${subject.key}`),
  }))
  const missing = resolved.filter((subject) => subject.value === undefined).length
  if (missing > 0)
    throw new ImportInputError(`${missing} subject names resolve to no person or source`)
  const known = resolved.filter((subject) => subject.value !== null)
  addWarning(warnings, 'LINK_AMBIGUOUS', resolved.length - known.length)
  return known as Array<{ relationTo: 'people' | 'sources'; value: number | string }>
}

const groupByRef = (docs: Entry[]) => {
  const byRef = new Map<string, Entry>()
  for (const doc of docs) {
    const ref = doc.processing?.importRef
    if (!ref) continue
    if (byRef.has(ref)) throw new ImportStateError('two entries share one importRef')
    byRef.set(ref, doc)
  }
  return byRef
}

const rejectDuplicateRefs = (drafts: EntryDraft[]) => {
  if (new Set(drafts.map((draft) => draft.importRef)).size < drafts.length) {
    throw new ImportInputError('duplicate draft importRef')
  }
}

const upsert = async (
  context: ImportContext,
  draft: EntryDraft,
  resolved: {
    body: unknown
    subjects: Array<{ relationTo: 'people' | 'sources'; value: number | string }>
  },
  stored: Entry | undefined,
) => {
  const { body, subjects } = resolved
  const owned = {
    title: draft.title,
    kind: draft.kind,
    language: draft.language,
    occurredAt: draft.occurredAt,
    datePrecision: draft.datePrecision,
    body,
    subjects: subjects as EntrySubject[],
    writtenAt: draft.writtenAt,
    correspondence: wantedCorrespondence(draft.correspondence),
  }
  if (!stored) {
    const created = context.apply
      ? await context.payload.create({
          collection: 'entries',
          data: {
            ...owned,
            body: body as Entry['body'],
            needsReview: draft.needsReview,
            processing: { importRef: draft.importRef },
          },
          ...callOptions(context),
        })
      : undefined
    return { action: 'create', id: created?.id ?? `new:${draft.importRef}` } as const
  }
  if (!changed(stored, draft, owned)) return { action: 'unchanged', id: stored.id } as const
  if (context.apply) {
    await context.payload.update({
      collection: 'entries',
      id: stored.id,
      data: { ...owned, body: body as Entry['body'] },
      ...callOptions(context),
    })
  }
  return { action: 'update', id: stored.id } as const
}

/** What entries read from earlier steps and hand to later ones: subject ids, the importRef to id map, and the warning counts. */
export type EntrySyncState = {
  toBody: (blocks: EntryDraft['blocks']) => unknown
  ids: SubjectIds
  entryIds: Map<string, number | string>
  warnings: Warnings
}

export type EntrySyncResult = SyncCounts & {
  byKind: Record<string, number>
  needsReview: number
}

/**
 * Creates or updates one entry per draft, keyed by `processing.importRef`, writing only what differs.
 * An entry in the trash is left alone, and `needsReview` is only set on create so a review done in Admin survives reruns.
 */
export const syncEntries = async (
  context: ImportContext,
  drafts: EntryDraft[],
  state: EntrySyncState,
) => {
  const { toBody, ids, entryIds, warnings } = state
  rejectDuplicateRefs(drafts)
  const stored = groupByRef(
    await findAll(context, 'entries', {
      'processing.importRef': { in: drafts.map((draft) => draft.importRef) },
    }),
  )
  const counts = emptyCounts()
  const result: EntrySyncResult = { ...counts, byKind: {}, needsReview: 0 }
  await inSequence(drafts, async (draft) => {
    const body = toBody(draft.blocks)
    const subjects = resolveSubjects(draft, ids, warnings)
    const existing = stored.get(draft.importRef)
    if (!hasEntryTextContent(body)) {
      addWarning(warnings, 'DIARY_EMPTY_BODY')
    } else if (existing?.deletedAt) {
      addWarning(warnings, 'ENTRY_TRASHED')
      entryIds.set(draft.importRef, existing.id)
    } else {
      const done = await upsert(context, draft, { body, subjects }, existing)
      result[done.action]++
      result.byKind[draft.kind] = (result.byKind[draft.kind] ?? 0) + 1
      result.needsReview += draft.needsReview ? 1 : 0
      entryIds.set(draft.importRef, done.id)
    }
  })
  return result
}
