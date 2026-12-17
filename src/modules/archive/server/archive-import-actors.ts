import type { Person, Source } from '@/payload-types'

import { nameKey } from '../model/obsidian-links'
import { addWarning, type PersonDraft, type SourceDraft, type Warnings } from '../model/import-plan'
import {
  callOptions,
  emptyCounts,
  findAll,
  inSequence,
  type ImportContext,
  type SyncCounts,
} from './archive-import-context'

/** Ids of people and sources by `<relationTo>:<match key>`; a row a dry run would create gets a `new:` placeholder. */
export type SubjectIds = Map<string, number | string>

type Aliased = { name?: string; title?: string; aliases?: Array<{ value: string }> | null }

const keysOf = (doc: Aliased) =>
  [doc.name ?? doc.title ?? '', ...(doc.aliases ?? []).map((alias) => alias.value)].map(nameKey)

const newAliases = (doc: Aliased, wanted: string[]) => {
  const known = new Set(keysOf(doc))
  return wanted.filter((alias) => !known.has(nameKey(alias)))
}

const aliasRows = (doc: Aliased, added: string[]) => [
  ...(doc.aliases ?? []),
  ...added.map((value) => ({ value })),
]

const isBlank = (value: string | null | undefined) => (value ?? '').trim() === ''

const personUpdate = (person: Person, draft: PersonDraft) => {
  const added = newAliases(person, draft.aliases)
  const fillsNotes = !isBlank(draft.notes) && isBlank(person.notes)
  if (person.reviewStatus === 'merged' || (added.length === 0 && !fillsNotes)) return undefined
  return {
    ...(added.length > 0 ? { aliases: aliasRows(person, added) } : {}),
    ...(fillsNotes ? { notes: draft.notes } : {}),
  }
}

const sourceUpdate = (source: Source, draft: SourceDraft) => {
  const added = newAliases(source, draft.aliases)
  const creator = !isBlank(draft.creator) && isBlank(source.creator)
  const language = !source.language && draft.language !== null
  if (added.length === 0 && !creator && !language) return undefined
  return {
    ...(added.length > 0 ? { aliases: aliasRows(source, added) } : {}),
    ...(creator ? { creator: draft.creator } : {}),
    ...(language ? { language: draft.language } : {}),
  }
}

const idsByKey = (docs: Array<Aliased & { id: number }>, resolve: (id: number) => number) => {
  const owners = new Map<string, Set<number>>()
  for (const doc of docs) {
    for (const key of keysOf(doc)) {
      owners.set(key, (owners.get(key) ?? new Set<number>()).add(resolve(doc.id)))
    }
  }
  return owners
}

const upsertPerson = async (
  context: ImportContext,
  draft: PersonDraft,
  match: Person | undefined,
  resolvedId: number | undefined,
) => {
  const key = nameKey(draft.name)
  if (match) {
    const data = personUpdate(match, draft)
    if (data && context.apply) {
      await context.payload.update({
        collection: 'people',
        id: match.id,
        data,
        ...callOptions(context),
      })
    }
    return { action: data ? 'update' : 'unchanged', id: resolvedId ?? match.id } as const
  }
  const data = {
    name: draft.name,
    aliases: draft.aliases.map((value) => ({ value })),
    notes: draft.notes,
    reviewStatus: 'verified',
    isRolePlaceholder: false,
  } as const
  const created = context.apply
    ? await context.payload.create({ collection: 'people', data, ...callOptions(context) })
    : undefined
  return { action: 'create', id: created?.id ?? `new:${key}` } as const
}

const upsertSource = async (
  context: ImportContext,
  draft: SourceDraft,
  match: Source | undefined,
) => {
  if (match) {
    const data = sourceUpdate(match, draft)
    if (data && context.apply) {
      await context.payload.update({
        collection: 'sources',
        id: match.id,
        data,
        ...callOptions(context),
      })
    }
    return { action: data ? 'update' : 'unchanged', id: match.id } as const
  }
  const data = {
    title: draft.title,
    type: draft.type,
    creator: draft.creator,
    language: draft.language,
    aliases: draft.aliases.map((value) => ({ value })),
    needsReview: false,
  } as const
  const created = context.apply
    ? await context.payload.create({ collection: 'sources', data, ...callOptions(context) })
    : undefined
  return { action: 'create', id: created?.id ?? `new:${nameKey(draft.title)}` } as const
}

/**
 * Creates the people the vault names and adds missing aliases, and notes only where the person has none, to the ones that exist (matched by name or alias key).
 * A key that names several people is counted as `PERSON_AMBIGUOUS` and left alone.
 * Registers every unambiguous person key of the database in `ids`, so bundle names resolve even when no draft names them.
 */
export const syncPeople = async (
  context: ImportContext,
  drafts: PersonDraft[],
  ids: SubjectIds,
  warnings: Warnings,
) => {
  const existing = await findAll(context, 'people')
  const byId = new Map(existing.map((person) => [person.id, person]))
  const target = (id: number) => {
    const person = byId.get(id)
    const mergedInto = person?.reviewStatus === 'merged' ? person.mergedInto : undefined
    return typeof mergedInto === 'object' && mergedInto !== null
      ? mergedInto.id
      : (mergedInto ?? id)
  }
  const owners = idsByKey(existing, target)
  for (const [key, set] of owners) if (set.size === 1) ids.set(`people:${key}`, [...set][0] ?? 0)
  const counts = emptyCounts()
  await inSequence(drafts, async (draft) => {
    const key = nameKey(draft.name)
    const matchIds = [...(owners.get(key) ?? [])]
    if (matchIds.length > 1) {
      addWarning(warnings, 'PERSON_AMBIGUOUS')
      counts.unchanged++
      return
    }
    const matchId = matchIds[0]
    const found = await upsertPerson(
      context,
      draft,
      matchId === undefined ? undefined : byId.get(matchId),
      matchId,
    )
    counts[found.action]++
    ids.set(`people:${key}`, found.id)
  })
  return counts satisfies SyncCounts
}

/** Creates the sources the vault names and fills a missing creator and language and adds missing aliases of the ones that exist (same type, matched by title or alias key). */
export const syncSources = async (
  context: ImportContext,
  drafts: SourceDraft[],
  ids: SubjectIds,
) => {
  const existing = await findAll(context, 'sources')
  const matches = new Map<string, Source>()
  for (const source of existing) {
    for (const key of keysOf(source)) {
      if (!matches.has(`${source.type}:${key}`)) matches.set(`${source.type}:${key}`, source)
    }
  }
  const counts = emptyCounts()
  await inSequence(drafts, async (draft) => {
    const key = nameKey(draft.title)
    const found = await upsertSource(context, draft, matches.get(`${draft.type}:${key}`))
    counts[found.action]++
    ids.set(`sources:${key}`, found.id)
  })
  return counts satisfies SyncCounts
}
