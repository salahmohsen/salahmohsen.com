import {
  APIError,
  type CollectionAfterChangeHook,
  type CollectionAfterDeleteHook,
  type CollectionBeforeChangeHook,
  type CollectionBeforeDeleteHook,
  type PayloadRequest,
} from 'payload'

import type { Entry } from '@/payload-types'
import { inSequence } from '@/shared/lib/in-sequence'

import { contentFingerprint } from '../model/content-fingerprint'
import {
  compileCorrespondenceText,
  inboundSenderIds,
  senderSubjects,
  storedSender,
} from '../model/correspondence'
import {
  isLinkTo,
  linkedSubjects,
  linksTo,
  mergeEntrySubjects,
  rewriteLinks,
  type SubjectValue,
} from '../model/entry-links'
import { extractEntryText } from '../model/entry-text'

type Ref = number | string

const findByIds = async <Slug extends 'people' | 'sources'>(
  req: PayloadRequest,
  collection: Slug,
  ids: Ref[],
  select: Record<string, true>,
) => {
  const { docs } = await req.payload.find({
    collection,
    where: { id: { in: ids } },
    select,
    pagination: false,
    depth: 0,
    overrideAccess: true,
    req,
  })
  return docs
}

/** Name of each existing person among `ids`, keyed by `String(id)`; no query for an empty list. */
export const peopleNames = async (req: PayloadRequest, ids: Ref[]) => {
  if (ids.length === 0) return new Map<string, string>()
  const people = await findByIds(req, 'people', ids, { name: true })
  return new Map(people.map((person) => [String(person.id), person.name]))
}

/** The `refs` that still name a stored person or source, in their order. */
export const existingSubjects = async (req: PayloadRequest, refs: SubjectValue[]) => {
  const found = new Set<string>()
  for (const relationTo of ['people', 'sources'] as const) {
    const ids = refs.filter((ref) => ref.relationTo === relationTo).map((ref) => ref.value)
    if (ids.length === 0) continue
    for (const doc of await findByIds(req, relationTo, ids, {}))
      found.add(`${relationTo}:${doc.id}`)
  }
  return refs.filter((ref) => found.has(`${ref.relationTo}:${ref.value}`))
}

/** After a hard delete of a `relationTo` document, unwraps every internal body link to it, leaving the link text and `bodyText` as they were. */
export const unlinkFromEntries = (relationTo: 'people' | 'sources' | 'entries' | 'life-events') =>
  (async ({ id, req }) => {
    const { docs } = await req.payload.find({
      collection: 'entries',
      where: { kind: { not_equals: 'correspondence' } },
      select: { body: true },
      pagination: false,
      trash: true,
      depth: 0,
      overrideAccess: true,
      req,
    })
    await inSequence(
      docs.filter((doc) => linksTo(doc.body, relationTo, id)),
      (doc) =>
        req.payload.update({
          collection: 'entries',
          id: doc.id,
          trash: true,
          overrideAccess: true,
          req,
          data: {
            body: rewriteLinks(doc.body, (fields) =>
              isLinkTo(fields, relationTo, id) ? null : fields,
            ) as typeof doc.body,
          },
        }),
    )
  }) satisfies CollectionAfterDeleteHook

const sentBy = (id: Ref) => ({ 'correspondence.messages.from': { equals: id } })

/** Refuses to hard-delete a person who sent messages in any entry, trashed ones included. */
export const keepMessageSenders: CollectionBeforeDeleteHook = async ({ id, req }) => {
  const { totalDocs } = await req.payload.count({
    collection: 'entries',
    where: sentBy(id),
    trash: true,
    overrideAccess: true,
    req,
  })
  if (totalDocs > 0) {
    throw new APIError(
      `This person sent messages in ${totalDocs} correspondence entries, trashed ones included. Pick another sender for those messages before deleting.`,
      409,
    )
  }
}

/** After a rename, resaves the person's live threads so `bodyText` and its fingerprint carry the new name. */
export const refreshSenderText: CollectionAfterChangeHook = async ({
  doc,
  previousDoc,
  operation,
  req,
}) => {
  if (operation !== 'update' || previousDoc?.name === doc.name) return doc
  const { docs } = await req.payload.find({
    collection: 'entries',
    where: sentBy(doc.id),
    select: {},
    pagination: false,
    depth: 0,
    overrideAccess: true,
    req,
  })
  await inSequence(docs, (entry) =>
    req.payload.update({
      collection: 'entries',
      id: entry.id,
      data: {},
      overrideAccess: true,
      req,
    }),
  )
  return doc
}

const withFingerprint = <Next extends { bodyText: string | null }>(
  next: Next,
  merged: object,
  processing: Partial<Entry['processing']> | undefined,
) => {
  const fingerprint =
    next.bodyText === null ? undefined : contentFingerprint({ ...merged, bodyText: next.bodyText })
  return fingerprint === undefined
    ? next
    : { ...next, processing: { ...processing, contentFingerprint: fingerprint } }
}

/**
 * Keeps an entry's stored shape canonical: a thread compiles its `bodyText`, clears `body`, and unions its senders into `subjects`;
 * any other entry derives `bodyText` from `body`, unions the people and sources it links into `subjects`, and clears the thread fields.
 */
export const entryBeforeChange = (async ({ data, originalDoc, req }) => {
  const original = originalDoc as Partial<Entry> | undefined
  const merged = { ...original, ...data }
  if (merged.kind === 'correspondence') {
    const correspondence = { ...original?.correspondence, ...data.correspondence }
    const rows: Array<Record<string, unknown>> = Array.isArray(correspondence.messages)
      ? correspondence.messages
      : []
    const personNames = await peopleNames(req, inboundSenderIds(rows))
    const messages = rows.map((row) => ({ ...row, from: storedSender(row, personNames) }))
    return withFingerprint(
      {
        ...data,
        kind: merged.kind,
        body: null,
        bodyText: compileCorrespondenceText(messages, merged.occurredAt, personNames),
        subjects: mergeEntrySubjects(merged.subjects, senderSubjects(messages)),
        correspondence: { ...correspondence, messages },
      },
      merged,
      data.processing,
    )
  }
  const linked = await existingSubjects(req, linkedSubjects(merged.body))
  return withFingerprint(
    {
      ...data,
      kind: merged.kind,
      bodyText: extractEntryText(merged.body) ?? null,
      subjects: mergeEntrySubjects(merged.subjects, linked),
      correspondence: { channel: null, threadRef: null, messages: [] },
    },
    merged,
    data.processing,
  )
}) satisfies CollectionBeforeChangeHook<Entry>
