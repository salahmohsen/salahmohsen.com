import type { Entry } from '@/payload-types'

import { relationId } from '../model/entry-links'
import { extractEntryText, normalizeEntryText } from '../model/entry-text'
import {
  ImportInputError,
  ImportStateError,
  type EntryDraft,
  type MarkdownBlock,
} from '../model/import-plan'
import { prepareObsidianMarkdown, renderObsidianLinks } from '../model/obsidian-markdown'
import type { SubjectIds } from './archive-import-actors'
import { bodyKey } from './archive-import-body'
import { callOptions, findAll, instantOf, type ImportContext } from './archive-import-context'

type Thread = Extract<EntryDraft, { kind: 'correspondence' }>['correspondence']

export type MessageState = {
  predecessors: Map<string, Entry>
  convert: (blocks: MarkdownBlock[]) => unknown
  ids: SubjectIds
}

const text = (value: string | null | undefined) => (value === '' ? null : (value ?? null))

const relationKey = (value: unknown) => {
  const id = relationId(value)
  return id === undefined ? null : String(id)
}

type MessageLike = {
  direction?: string | null
  from?: unknown
  sentAt?: string | null
  body?: string | null
  externalId?: string | null
}

type ThreadLike = {
  channel?: string | null
  threadRef?: string | null
  messages?: MessageLike[]
} | null

const messageKey = (message: MessageLike) =>
  JSON.stringify([
    message.direction ?? null,
    relationKey(message.from),
    instantOf(message.sentAt),
    message.body,
    text(message.externalId),
  ])

export const correspondenceKey = (thread: ThreadLike | undefined) =>
  JSON.stringify([
    thread?.channel ?? null,
    text(thread?.threadRef),
    (thread?.messages ?? []).map(messageKey),
  ])

const verifyLegacyMessage = (row: Entry, wanted: MessageLike, legacy: unknown) => {
  const original = row.correspondence!.messages[0]!
  if (
    messageKey(original) !== messageKey({ ...wanted, body: extractEntryText(legacy) }) ||
    (row.body && bodyKey(row.body) !== bodyKey(legacy))
  ) {
    throw new ImportStateError('legacy message content differs from the bundle')
  }
}

/** Compare the current thread to Markdown and the predecessor to the original Lexical conversion. */
export const storedThread = (
  { channel, threadRef, messages }: Thread,
  stored: Entry | undefined,
  state: MessageState,
) => {
  const current = new Map(
    stored?.correspondence?.messages.map((message) => [message.externalId, message]),
  )
  return {
    channel,
    threadRef,
    messages: messages.map(({ direction, fromKey, sentAt, body, externalId }) => {
      const from = fromKey === null ? null : state.ids.get(`people:${fromKey}`)
      if (fromKey !== null && !from)
        throw new ImportInputError('message sender does not resolve to one person')
      const wanted = { direction, from, sentAt, externalId, body: normalizeEntryText(body) }
      const predecessor = state.predecessors.get(externalId)
      if (!predecessor) return wanted
      const previous = current.get(externalId)
      if (previous && messageKey(previous) !== messageKey(wanted)) {
        throw new ImportStateError('stored message content differs from the bundle')
      }
      const legacy = state.convert(prepareObsidianMarkdown(body, renderObsidianLinks).blocks)
      verifyLegacyMessage(predecessor, wanted, legacy)
      return wanted
    }),
  }
}

/** A metadata save can clear the migrated rich body before retirement. Only recover the link evidence, never the current message. */
export const legacyBodies = async (context: ImportContext, stored: Map<string, Entry>) => {
  const missing = [...stored.values()].filter((row) => !row.body && !row.deletedAt)
  if (!missing.length) return stored
  const { docs } = await context.payload.findVersions({
    collection: 'entries',
    where: {
      parent: { in: missing.map(({ id }) => id) },
      'version.kind': { equals: 'correspondence' },
      'version.body': { exists: true },
    },
    sort: '-id',
    pagination: false,
    ...callOptions(context),
  })
  const result = new Map(stored)
  for (const { parent, version } of docs) {
    const ref = version.processing?.importRef
    const row = ref && result.get(ref)
    if (ref && row && row.id === relationId(parent) && !row.body)
      result.set(ref, { ...row, body: version.body })
  }
  return result
}

const checkOwner = (row: Entry, threads: Map<string, string>, destinations: Set<string>) => {
  const ref = row.processing?.importRef
  const ids = (row.correspondence?.messages ?? []).map(({ externalId }) => externalId ?? '')
  if (ids.some((id) => threads.has(id) && threads.get(id) !== ref)) {
    throw new ImportStateError('message already belongs to another live thread')
  }
  if (!ref || !destinations.has(ref)) return
  if (new Set(ids).size !== ids.length || ids.some((id) => !threads.has(id))) {
    throw new ImportStateError('bundle omits stored messages or cannot identify them uniquely')
  }
}

/** Check the full stored arrays before a timeline import can replace any thread. */
export const checkStoredMessages = async (
  context: ImportContext,
  threads: Map<string, string>,
  predecessors: Entry[],
) => {
  const destinations = new Set(threads.values())
  if (!threads.size) return destinations
  const missing = predecessors.filter(
    (row) => row.kind === 'correspondence' && !row.correspondence?.threadRef,
  )
  if (missing.length) {
    throw new ImportStateError(
      `${missing.length} legacy entries missing threadRef. Verify each Gmail thread and assign it in Admin before preview. See README.md#legacy-thread-recovery`,
    )
  }
  const owners = await findAll(context, 'entries', {
    or: [
      { 'processing.importRef': { in: [...destinations] } },
      { 'correspondence.messages.externalId': { in: [...threads.keys()] } },
    ],
  })
  const retiring = new Set(predecessors.map(({ id }) => id))
  for (const row of owners) {
    if (!row.deletedAt && !retiring.has(row.id)) checkOwner(row, threads, destinations)
  }
  return destinations
}
