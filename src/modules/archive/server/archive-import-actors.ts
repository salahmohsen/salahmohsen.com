import type { Person, Source } from '@/payload-types'
import { inSequence } from '@/shared/lib/in-sequence'

import { nameKey } from '../model/obsidian-links'
import { addWarning, type PersonDraft, type SourceDraft, type Warnings } from '../model/import-plan'
import type { MatcherPerson } from '../model/people-matcher'
import { terminalId } from '../model/terminal-id'
import {
  callOptions,
  emptyCounts,
  findAll,
  type ImportContext,
  type SyncCounts,
} from './archive-import-context'

/** Ids of people and sources by `<relationTo>:<match key>`; a row a dry run would create gets a `new:` placeholder, and `null` marks a key that names several rows. */
export type SubjectIds = Map<string, number | string | null>

/** What people sync shares with later steps: subject ids, warning counts, and the matcher roster it fills. */
export type PeopleSyncState = {
  ids: SubjectIds
  warnings: Warnings
  roster: Map<number | string, MatcherPerson>
}

type Aliased = { name?: string; title?: string; aliases?: Array<{ value: string }> | null }

type PersonState = Pick<Person, 'name' | 'aliases' | 'notes' | 'reviewStatus' | 'mergedInto'> & {
  id: number | string
}

type SourceState = Pick<Source, 'title' | 'type' | 'creator' | 'language' | 'aliases'> & {
  id: number | string
}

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

const personUpdate = (person: PersonState, draft: PersonDraft) => {
  const added = newAliases(person, draft.aliases)
  const fillsNotes = !isBlank(draft.notes) && isBlank(person.notes)
  if (person.reviewStatus === 'merged' || (added.length === 0 && !fillsNotes)) return undefined
  return {
    ...(added.length > 0 ? { aliases: aliasRows(person, added) } : {}),
    ...(fillsNotes ? { notes: draft.notes } : {}),
  }
}

const sourceUpdate = (source: SourceState, draft: SourceDraft) => {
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

const mergedIntoId = (person: Pick<Person, 'reviewStatus' | 'mergedInto'> | undefined) => {
  const target = person?.reviewStatus === 'merged' ? person.mergedInto : undefined
  return typeof target === 'object' && target !== null ? target.id : (target ?? undefined)
}

const rosterEntry = (id: number | string, state: PersonState) =>
  ({
    id,
    name: state.name,
    aliases: (state.aliases ?? []).map((alias) => alias.value),
    mergedInto: state.reviewStatus === 'merged' ? (mergedIntoId(state) ?? null) : null,
  }) satisfies MatcherPerson

const matched = async <State extends { id: number | string }, Data extends object>(
  match: State,
  data: Data | undefined,
  write: (data: Data) => Promise<unknown> | undefined,
) => {
  if (data) await write(data)
  return {
    action: data ? 'update' : 'unchanged',
    state: data ? { ...match, ...data } : match,
  } as const
}

const upsertPerson = async (
  context: ImportContext,
  draft: PersonDraft,
  match: PersonState | undefined,
) => {
  if (match) {
    return matched(match, personUpdate(match, draft), (data) =>
      context.apply
        ? context.payload.update({
            collection: 'people',
            id: match.id,
            data,
            ...callOptions(context),
          })
        : undefined,
    )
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
  const id = created?.id ?? `new:${nameKey(draft.name)}`
  return { action: 'create', state: { ...data, id } } as const
}

const upsertSource = async (
  context: ImportContext,
  draft: SourceDraft,
  match: SourceState | undefined,
) => {
  if (match) {
    return matched(match, sourceUpdate(match, draft), (data) =>
      context.apply
        ? context.payload.update({
            collection: 'sources',
            id: match.id,
            data,
            ...callOptions(context),
          })
        : undefined,
    )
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
  const id = created?.id ?? `new:${draft.type}:${nameKey(draft.title)}`
  return { action: 'create', state: { ...data, id } } as const
}

const peopleRegistry = (existing: Person[], ids: SubjectIds) => {
  const fetched = new Map(existing.map((person) => [person.id, person]))
  const mergedInto = new Map(existing.map((person) => [person.id, mergedIntoId(person)]))
  const states = new Map<number | string, PersonState>(fetched)
  const owners = new Map<string, Set<number | string>>()
  const claim = (id: number | string, doc: PersonState) => {
    for (const key of keysOf(doc)) {
      const set = (owners.get(key) ?? new Set<number | string>()).add(id)
      owners.set(key, set)
      if (set.size === 1) ids.set(`people:${key}`, id)
      else ids.delete(`people:${key}`)
    }
  }
  for (const person of existing) claim(terminalId(mergedInto, person.id), person)
  return { states, owners, claim }
}

/**
 * Creates the people the vault names and adds missing aliases, and notes only where the person has none, to the ones that exist (matched by name or alias key; a merged person resolves to the one it was merged into).
 * A key that names several people is counted as `PERSON_AMBIGUOUS` and left alone.
 * Registers every unambiguous person key of the database in `ids`, so bundle names resolve even when no draft names them.
 * Fills `roster` with every person as the matcher sees them, dry-run creations included; it is an out-parameter so no name reaches a step result.
 */
export const syncPeople = async (
  context: ImportContext,
  drafts: PersonDraft[],
  { ids, warnings, roster }: PeopleSyncState,
) => {
  const { states, owners, claim } = peopleRegistry(await findAll(context, 'people'), ids)
  const counts = emptyCounts()
  await inSequence(drafts, async (draft) => {
    const matchIds = [...(owners.get(nameKey(draft.name)) ?? [])]
    if (matchIds.length > 1) {
      addWarning(warnings, 'PERSON_AMBIGUOUS')
      counts.unchanged++
      return
    }
    const matchId = matchIds[0]
    const found = await upsertPerson(
      context,
      draft,
      matchId === undefined ? undefined : states.get(matchId),
    )
    counts[found.action]++
    states.set(found.state.id, found.state)
    claim(found.state.id, found.state)
  })
  for (const [id, state] of states) roster.set(id, rosterEntry(id, state))
  return counts satisfies SyncCounts
}

/** Creates the sources the vault names and fills a missing creator and language and adds missing aliases of the ones that exist (same type, matched by title or alias key). */
export const syncSources = async (
  context: ImportContext,
  drafts: SourceDraft[],
  ids: SubjectIds,
) => {
  const matches = new Map<string, SourceState>()
  const remember = (source: SourceState) => {
    for (const key of keysOf(source)) {
      const known = matches.get(`${source.type}:${key}`)
      if (!known || known.id === source.id) matches.set(`${source.type}:${key}`, source)
    }
  }
  for (const source of await findAll(context, 'sources')) remember(source)
  const counts = emptyCounts()
  await inSequence(drafts, async (draft) => {
    const key = nameKey(draft.title)
    const found = await upsertSource(context, draft, matches.get(`${draft.type}:${key}`))
    counts[found.action]++
    remember(found.state)
    const known = ids.get(`sources:${key}`)
    ids.set(
      `sources:${key}`,
      known === undefined || known === found.state.id ? found.state.id : null,
    )
  })
  return counts satisfies SyncCounts
}
