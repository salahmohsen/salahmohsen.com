import { getDataLoader } from 'payload'

import type { Entry } from '@/payload-types'
import { inSequence } from '@/shared/lib/in-sequence'

import { mergeEntrySubjects, relationId, type SubjectValue } from '../model/entry-links'
import { extractEntryText, hasEntryTextContent } from '../model/entry-text'
import {
  addWarning,
  ImportInputError,
  ImportStateError,
  type EntryDraft,
  type MarkdownBlock,
  type Warnings,
} from '../model/import-plan'
import type { MatchHit, PeopleMatcher } from '../model/people-matcher'
import type { SubjectIds } from './archive-import-actors'
import type { AliasAudit } from './archive-import-audit'
import { bodyKey, draftBody } from './archive-import-body'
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
type Thread = Extract<EntryDraft, { kind: 'correspondence' }>['correspondence']

/** What entries read from earlier steps and hand to later ones. */
export type EntrySyncState = {
  convert: (blocks: MarkdownBlock[]) => unknown
  matcher: PeopleMatcher
  audit: AliasAudit
  ids: SubjectIds
  entryIds: Map<string, Ref>
  peopleByRef: Map<string, Ref[]>
  warnings: Warnings
}

export type EntrySyncResult = SyncCounts & {
  relinked: number
  byKind: Record<string, number>
  needsReview: number
}

type Planned = {
  draft: EntryDraft
  explicit: SubjectValue[]
  alias: SubjectValue[]
  hits: MatchHit[]
  empty: boolean
  converted: unknown
}

const noThread = { channel: null, threadRef: null, messages: [] }

const text = (value: string | null | undefined) => (value === '' ? null : (value ?? null))

const subjectKeys = (subjects: Array<{ relationTo: string; value: unknown }> | null | undefined) =>
  (subjects ?? []).map((subject) => `${subject.relationTo}:${relationId(subject.value)}`)

const relationKey = (value: unknown) => {
  const id = relationId(value)
  return id === undefined ? null : String(id)
}

type ThreadLike = {
  channel?: string | null
  threadRef?: string | null
  messages?: Array<{
    direction?: string | null
    from?: unknown
    sentAt?: string | null
    body?: string | null
    externalId?: string | null
  }>
} | null

const correspondenceKey = (thread: ThreadLike | undefined) =>
  JSON.stringify([
    thread?.channel ?? null,
    text(thread?.threadRef),
    (thread?.messages ?? []).map((message) => [
      message.direction ?? null,
      relationKey(message.from),
      instantOf(message.sentAt),
      message.body ?? '',
      text(message.externalId),
    ]),
  ])

const storedThread = ({ channel, threadRef, messages }: Thread, ids: SubjectIds) => ({
  channel,
  threadRef,
  messages: messages.map(({ direction, fromKey, sentAt, body, externalId }) => ({
    direction,
    sentAt,
    body,
    externalId,
    from: fromKey === null ? null : ids.get(`people:${fromKey}`),
  })),
})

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
  return known as SubjectValue[]
}

/** Index stored entries, refusing multiple rows for a single import identity, including trash. */
export const entriesByRef = async (context: ImportContext, refs: string[]) => {
  const byRef = new Map<string, Entry>()
  if (!refs.length) return byRef
  const docs = await findAll(context, 'entries', { 'processing.importRef': { in: refs } })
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

const plan = (draft: EntryDraft, state: EntrySyncState) => {
  const converted = draft.kind === 'correspondence' ? undefined : state.convert(draft.blocks)
  const texts =
    draft.kind === 'correspondence'
      ? [draft.title, ...draft.correspondence.messages.map((message) => message.body)]
      : [extractEntryText(converted) ?? '']
  const hits = texts.flatMap((value) => state.matcher.matchText(value))
  const empty = draft.kind !== 'correspondence' && !hasEntryTextContent(converted)
  if (empty) addWarning(state.warnings, 'DIARY_EMPTY_BODY')
  return {
    draft,
    explicit: resolveSubjects(draft, state.ids, state.warnings),
    alias: hits.map(({ personId }) => ({ relationTo: 'people', value: personId }) as const),
    hits,
    empty,
    converted,
  } satisfies Planned
}

const desired = (item: Planned, stored: Entry | undefined, state: EntrySyncState) => {
  const { draft } = item
  const subjects = mergeEntrySubjects(stored?.subjects ?? [], [...item.explicit, ...item.alias])
  const common = {
    title: draft.title,
    kind: draft.kind,
    language: draft.language,
    occurredAt: draft.occurredAt,
    datePrecision: draft.datePrecision,
    writtenAt: draft.writtenAt,
    subjects,
  }
  if (draft.kind === 'correspondence') {
    const people = subjects.filter(({ relationTo }) => relationTo === 'people')
    state.peopleByRef.set(
      draft.importRef,
      people.map(({ value }) => value),
    )
    return { ...common, body: null, correspondence: storedThread(draft.correspondence, state.ids) }
  }
  const resolveId = (target: Parameters<Parameters<typeof draftBody>[2]>[0]) => {
    const id =
      target.relationTo === 'entries'
        ? state.entryIds.get(target.importRef)
        : state.ids.get(`${target.relationTo}:${target.key}`)
    return id ?? undefined
  }
  return { ...common, body: draftBody(state.convert, draft, resolveId), correspondence: noThread }
}

type Wanted = ReturnType<typeof desired>

const toData = (wanted: Wanted) => ({
  ...wanted,
  body: wanted.body as Entry['body'],
  subjects: wanted.subjects as Array<{ relationTo: 'people' | 'sources'; value: number }>,
  correspondence: wanted.correspondence as Entry['correspondence'],
})

const changed = (stored: Entry, draft: EntryDraft, wanted: Wanted) =>
  [
    stored.title !== draft.title,
    stored.language !== draft.language,
    stored.datePrecision !== draft.datePrecision,
    instantOf(stored.occurredAt) !== instantOf(draft.occurredAt),
    instantOf(stored.writtenAt) !== instantOf(draft.writtenAt),
    bodyKey(stored.body ?? null) !== bodyKey(wanted.body),
    !sameSet(subjectKeys(stored.subjects), subjectKeys(wanted.subjects)),
    draft.kind === 'correspondence' &&
      correspondenceKey(stored.correspondence) !== correspondenceKey(wanted.correspondence),
  ].some(Boolean)

const recordAudit = (item: Planned, known: Set<string>, state: EntrySyncState) => {
  const present = new Set([...known, ...subjectKeys(item.explicit)])
  const added = new Set(subjectKeys(item.alias).filter((key) => !present.has(key)))
  state.audit.entry(item.hits, added.size)
}

const tally = (result: EntrySyncResult, draft: EntryDraft) => {
  result.byKind[draft.kind] = (result.byKind[draft.kind] ?? 0) + 1
  result.needsReview += draft.needsReview ? 1 : 0
}

const create = async (context: ImportContext, draft: EntryDraft, wanted: Wanted) => {
  if (!context.apply) return `new:${draft.importRef}`
  const created = await context.payload.create({
    collection: 'entries',
    data: {
      ...toData(wanted),
      needsReview: draft.needsReview,
      processing: { importRef: draft.importRef },
    },
    ...callOptions(context),
  })
  return created.id
}

const update = async (
  context: ImportContext,
  id: Ref,
  data: Partial<ReturnType<typeof toData>>,
) => {
  if (context.apply) {
    await context.payload.update({
      collection: 'entries',
      id: id as number,
      data,
      ...callOptions(context),
    })
  }
}

/**
 * Creates or updates one entry per draft, keyed by `processing.importRef`, writing only what differs.
 * Every subject name resolves before the first write. Links between new entries resolve together after all creates.
 * An entry in the trash is left alone, and `needsReview` is only set on create so a review done in Admin survives reruns.
 */
export const syncEntries = async (
  context: ImportContext,
  drafts: EntryDraft[],
  state: EntrySyncState,
) => {
  rejectDuplicateRefs(drafts)
  const stored = await entriesByRef(
    context,
    drafts.map((draft) => draft.importRef),
  )
  for (const draft of drafts) {
    const doc = stored.get(draft.importRef)
    if (!doc) continue
    if (doc.kind !== draft.kind)
      throw new ImportStateError('entry importRef belongs to a different kind')
    if (draft.kind === 'correspondence') {
      if (doc.deletedAt) throw new ImportStateError('replacement thread is trashed')
      if (
        doc.correspondence?.threadRef !== draft.importRef ||
        doc.correspondence.channel !== draft.correspondence.channel
      ) {
        throw new ImportStateError('stored thread reference does not match its importRef')
      }
    }
    if (!doc.deletedAt) state.entryIds.set(draft.importRef, doc.id)
  }
  const items = drafts.map((draft) => plan(draft, state)).filter((item) => !item.empty)
  const result: EntrySyncResult = { ...emptyCounts(), relinked: 0, byKind: {}, needsReview: 0 }
  const written = new Map<string, string>()
  const created = await inSequence(
    items.filter(({ draft }) => !stored.has(draft.importRef)),
    async (item) => {
      const wanted = desired(item, undefined, state)
      const id = await create(context, item.draft, wanted)
      written.set(item.draft.importRef, bodyKey(wanted.body))
      result.create++
      tally(result, item.draft)
      recordAudit(item, new Set(), state)
      return [item.draft.importRef, id] as const
    },
  )
  // WARNING: Validating a person or source link can cache a miss for the same numeric entry ID before its insert.
  if (context.req) context.req.payloadDataLoader = getDataLoader(context.req)
  for (const [ref, id] of created) state.entryIds.set(ref, id)
  await inSequence(items, async (item) => {
    const { draft } = item
    const existing = stored.get(draft.importRef)
    if (existing?.deletedAt) {
      addWarning(state.warnings, 'ENTRY_TRASHED')
      return
    }
    const id = state.entryIds.get(draft.importRef)!
    const wanted = desired(item, existing, state)
    if (!existing) {
      if (bodyKey(wanted.body) === written.get(draft.importRef)) return
      await update(context, id, { body: toData(wanted).body })
      result.relinked++
      return
    }
    tally(result, draft)
    recordAudit(item, new Set(subjectKeys(existing.subjects)), state)
    if (!changed(existing, draft, wanted)) {
      result.unchanged++
      return
    }
    await update(context, id, toData(wanted))
    result.update++
  })
  return result
}
