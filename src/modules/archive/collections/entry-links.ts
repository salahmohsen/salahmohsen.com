import { sql } from '@payloadcms/db-postgres'
import {
  APIError,
  type CollectionAfterChangeHook,
  type CollectionAfterDeleteHook,
  type CollectionAfterReadHook,
  type CollectionBeforeChangeHook,
  type CollectionBeforeDeleteHook,
  type CollectionBeforeOperationHook,
  type FieldHook,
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
  positiveRelationId,
  rewriteLinks,
  type SubjectValue,
} from '../model/entry-links'
import { extractEntryText } from '../model/entry-text'
import { txRows } from './mcp/db'

type Ref = number | string

const entryIds = (value: unknown) =>
  new Set(
    (Array.isArray(value) ? value : [value])
      .map(positiveRelationId)
      .filter((id) => id !== undefined),
  )

/** Share the entry lock with retirement while adding evidence, leaving existing citations intact. */
export const requireLiveEntries: FieldHook = async ({ value, previousValue, req }) => {
  const previous = entryIds(previousValue)
  const ids = [...entryIds(value)].filter((id) => !previous.has(id))
  if (ids.length) {
    const { rows } = await txRows(
      req,
      sql`SELECT id FROM entries WHERE id IN ${ids} AND deleted_at IS NULL ORDER BY id FOR SHARE`,
    )
    if (rows.length !== ids.length)
      throw new APIError('Choose a live entry for each citation.', 409)
  }
  return value
}

type BodyNode = { children?: BodyNode[]; type: string; value?: unknown; relationTo?: string }

const privateUpload = (node: BodyNode) =>
  node.type === 'upload' && node.relationTo === 'private-media'

const uploads: (node: BodyNode) => BodyNode[] = (node) =>
  privateUpload(node) ? [node] : (node.children ?? []).flatMap(uploads)

const pruneUploads = (node: BodyNode, missing: Set<BodyNode>) => {
  if (!node.children) return
  node.children = node.children.filter((child) => !missing.has(child))
  for (const child of node.children) pruneUploads(child, missing)
}

/** Keep missing files out of the editor at both scalar and populated read depths. */
export const omitDeletedUploads: CollectionAfterReadHook = async ({ doc, req }) => {
  const root = doc.body?.root
  if (!root) return doc
  const nodes = uploads(root)
  if (!nodes.length) return doc
  const ids = nodes.map((node) => positiveRelationId(node.value)).filter((id) => id !== undefined)
  const existing = ids.length ? await findByIds(req, 'private-media', ids, {}) : []
  const found = new Set(existing.map(({ id }) => id))
  const missing = new Set(nodes.filter((node) => !found.has(positiveRelationId(node.value) ?? 0)))
  if (missing.size) pruneUploads(root, missing)
  return doc
}

const findByIds = async <Slug extends 'people' | 'sources' | 'private-media'>(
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

const senderNamesKey = sql`hashtext('archive-sender-names')`

/** Take exclusive access before an import, sender update or unlink locks any documents. */
export const lockSenderNames = (req: PayloadRequest) =>
  txRows(req, sql`SELECT pg_advisory_xact_lock(${senderNamesKey})`)

/** Allow concurrent saves and extraction, taking the shared lock before any row locks. */
export const shareSenderNames = (req: PayloadRequest) =>
  txRows(req, sql`SELECT pg_advisory_xact_lock_shared(${senderNamesKey})`)

/** Order entry and citation writes before Payload reads omitted fields or removes Admin edit locks. */
export const lockEntryLinks: CollectionBeforeOperationHook = async ({
  collection,
  operation,
  req,
}) => {
  if (operation === 'delete' || (collection.slug === 'people' && operation === 'update')) {
    await lockSenderNames(req)
  } else if (
    (collection.slug === 'entries' || collection.slug === 'life-events') &&
    (operation === 'create' || operation === 'update' || operation === 'restoreVersion')
  ) {
    await shareSenderNames(req)
  }
}

const peopleNames = async (req: PayloadRequest, ids: Ref[]) => {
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
      sort: 'id',
      pagination: false,
      trash: true,
      depth: 0,
      overrideAccess: true,
      req,
    })
    await inSequence(
      docs.filter((doc) => linksTo(doc.body, relationTo, id)),
      async (doc) => {
        const { rows } = await txRows<{ body: Entry['body'] }>(
          req,
          sql`SELECT body FROM entries WHERE id = ${doc.id} AND kind <> 'correspondence' FOR UPDATE`,
        )
        const body = rows[0]?.body
        if (!linksTo(body, relationTo, id)) return
        await req.payload.update({
          collection: 'entries',
          id: doc.id,
          trash: true,
          overrideAccess: true,
          req,
          data: {
            body: rewriteLinks(body, (fields) =>
              isLinkTo(fields, relationTo, id) ? null : fields,
            ) as typeof doc.body,
          },
        })
      },
    )
  }) satisfies CollectionAfterDeleteHook

const sentBy = (id: Ref) => ({ 'correspondence.messages.from': { equals: id } })

/** Refuses to hard-delete a person who sent messages in any entry, trashed ones included. */
export const keepMessageSenders: CollectionBeforeDeleteHook = async ({ id, req }) => {
  await txRows(req, sql`SELECT id FROM people WHERE id = ${id} FOR UPDATE`)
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
  const { rows } = await txRows<{ id: number }>(
    req,
    sql`SELECT id FROM entries WHERE deleted_at IS NULL AND id IN (
      SELECT _parent_id FROM entries_correspondence_messages WHERE from_id = ${doc.id}
    ) ORDER BY id FOR UPDATE`,
  )
  if (!rows.length) return doc
  const { docs } = await req.payload.find({
    collection: 'entries',
    where: { and: [{ id: { in: rows.map(({ id }) => id) } }, sentBy(doc.id)] },
    sort: 'id',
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
