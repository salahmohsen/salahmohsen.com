import type { Source } from '@/payload-types'

import type { Work } from './catalog'

const keys = (work: Pick<Source, 'identifiers'>) =>
  Object.entries(work.identifiers ?? {}).filter(([, value]) => value)
const name = (title: string) => title.normalize('NFKC').trim().toLowerCase()
const identifier = (key: string, value: string | null) => key + ':' + value

const conflict = (source: Source, work: Work) => {
  const stored = new Map(keys(source))
  return (
    source.type !== work.type ||
    (stored.has('isbn10') && work.identifiers.isbn13?.startsWith('979') === true) ||
    keys(work).some(([key, value]) => stored.has(key) && stored.get(key) !== value)
  )
}

const compatible = (matches: Set<Source>, source: Source, work: Work) =>
  matches.size === 1 && !conflict(source, work)

/** A title collision is a review candidate. Only an exact edition ID or an owner selection can bind it. */
export const sourceIndex = (sources: Source[]) => {
  const byKey = new Map<string, Source>()
  const byTitle = new Map<string, Set<number>>()
  const byId = new Map<number, Source>()
  const byProvenance = new Map<string, number>()
  const add = (source: Source) => {
    byId.set(source.id, source)
    for (const item of source.provenance ?? []) {
      if (item.url) byProvenance.set(identifier(item.provider, item.url), source.id)
    }
    for (const [key, value] of keys(source)) byKey.set(identifier(key, value), source)
    for (const title of [source.title, ...(source.aliases ?? []).map((row) => row.value)]) {
      const key = source.type + ':' + name(title)
      byTitle.set(key, (byTitle.get(key) ?? new Set()).add(source.id))
    }
  }
  sources.forEach(add)
  const previousMatch = (work: Work, candidates: number[], selection?: number | 'new') => {
    const previous = byProvenance.get(identifier(work.provider, work.url))
    if (previous && !candidates.includes(previous) && selection !== previous)
      return { held: 'changed-identifier', candidates: [previous, ...candidates] } as const
  }
  const exactMatches = (work: Work) => {
    const exact = new Set<Source>()
    for (const [key, value] of keys(work)) {
      const source = byKey.get(identifier(key, value))
      if (source) exact.add(source)
    }
    return exact
  }
  const match = (work: Work, selection?: number | 'new') => {
    const exact = exactMatches(work)
    const candidates = [...exact].map((source) => source.id)
    const held = previousMatch(work, candidates, selection)
    if (held) return held
    if (typeof selection === 'number') {
      const selected = byId.get(selection)
      if (!selected) return { held: 'unknown-source', candidates } as const
      exact.add(selected)
    }
    const [source] = exact
    if (source) {
      if (selection === 'new' || !compatible(exact, source, work))
        return { held: 'identifier-conflict', candidates } as const
      return { source }
    }
    const similar = byTitle.get(work.type + ':' + name(work.title))
    if (similar && selection !== 'new')
      return { held: 'title-only', candidates: [...similar] } as const
    return { source: undefined }
  }
  return { add, match }
}

const enrichment = (source: Source, work: Work) => {
  const { edition = {} } = source
  const { edition: incoming = {} } = work
  return {
    creator: source.creator ?? work.creator,
    originalTitle: source.originalTitle ?? work.originalTitle,
    originalLanguage: source.originalLanguage ?? work.originalLanguage,
    edition: {
      ...edition,
      year: edition.year ?? incoming.year,
      publisher: edition.publisher ?? incoming.publisher,
      language: edition.language ?? incoming.language,
    },
  }
}

export const sourceChange = (work: Work, source?: Source) => {
  const { provider, url, ...metadata } = work
  const identifiers = { ...source?.identifiers, ...work.identifiers }
  const previous = source?.provenance ?? []
  const known = previous.some((item) => item.provider === provider && item.url === url)
  const provenance = known
    ? previous
    : [...previous, { provider, url, retrievedAt: new Date().toISOString() }]
  if (!source) return { ...metadata, identifiers, provenance }
  const selected = provider === 'google-books' || provider === 'tmdb'
  if (known && (!selected || keys(source).length === keys({ identifiers }).length)) return
  if (selected) return { identifiers, provenance, ...enrichment(source, work) }
  return { identifiers, provenance }
}
