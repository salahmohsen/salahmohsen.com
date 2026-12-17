import type { MatchHit, PeopleMatcher } from '../model/people-matcher'

type FormUse = { hit: MatchHit; entries: number; hits: number }

const topFormLimit = 20

/** Collects what the people matcher found, as counts and ids only: no name, alias or text ever enters it. */
export const createAliasAudit = (matcher: PeopleMatcher) => {
  const used = new Map<string, FormUse>()
  const people = new Set<number | string>()
  const entries = { withMatches: 0, subjectsAdded: 0 }
  const lifeEvents = { withMatches: 0, peopleAdded: 0 }
  const observe = (hits: MatchHit[]) => {
    const counts = new Map<string, FormUse>()
    for (const hit of hits) {
      people.add(hit.personId)
      const key = `${hit.ownerId}:${hit.form}`
      counts.set(key, { hit, entries: 1, hits: (counts.get(key)?.hits ?? 0) + 1 })
    }
    for (const [key, count] of counts) {
      used.set(key, {
        hit: count.hit,
        entries: (used.get(key)?.entries ?? 0) + 1,
        hits: (used.get(key)?.hits ?? 0) + count.hits,
      })
    }
  }
  const forms = (reason: 'tooShort' | 'blocklisted' | 'ambiguous') =>
    matcher.forms.filter(({ excluded }) => excluded === reason).length
  return {
    entry: (hits: MatchHit[], subjectsAdded: number) => {
      if (hits.length === 0) return
      observe(hits)
      entries.withMatches++
      entries.subjectsAdded += subjectsAdded
    },
    lifeEvent: (hits: MatchHit[], peopleAdded: number) => {
      lifeEvents.peopleAdded += peopleAdded
      if (hits.length === 0) return
      observe(hits)
      lifeEvents.withMatches++
    },
    summary: () => ({
      forms: {
        eligible: matcher.forms.filter(({ excluded }) => excluded === undefined).length,
        tooShort: forms('tooShort'),
        blocklisted: forms('blocklisted'),
        ambiguous: forms('ambiguous'),
      },
      entries,
      lifeEvents,
      matchedPeople: people.size,
      topForms: [...used.values()]
        .sort((a, b) => b.hits - a.hits)
        .slice(0, topFormLimit)
        .map(({ hit, entries: entryCount, hits }) => {
          const info = matcher.forms.find(
            ({ ownerId, form }) => ownerId === hit.ownerId && form === hit.form,
          )
          return {
            person: typeof hit.personId === 'number' ? hit.personId : 'unsaved',
            owner: typeof hit.ownerId === 'number' ? hit.ownerId : 'unsaved',
            form: hit.form,
            tokens: info?.tokens ?? 0,
            script: info?.script ?? 'latin',
            entries: entryCount,
            hits,
          }
        }),
    }),
  }
}

export type AliasAudit = ReturnType<typeof createAliasAudit>
