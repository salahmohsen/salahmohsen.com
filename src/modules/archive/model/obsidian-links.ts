import { normalizeArabicSearch } from './arabic-search'
import {
  addWarning,
  type PersonDraft,
  type SourceDraft,
  type SubjectRef,
  type Warnings,
} from './import-plan'

const personKeys = (person: PersonDraft) =>
  [person.name, ...person.aliases].map((text) => normalizeArabicSearch(text))

/** Match key of a person's name or a source's title, the identity importers use everywhere. */
export const nameKey = (name: string) => normalizeArabicSearch(name)

export type LinkIndex = Map<string, Map<string, SubjectRef>>

const register = (index: LinkIndex, key: string, target: SubjectRef) => {
  if (key === '') return
  const targets = index.get(key) ?? new Map<string, SubjectRef>()
  targets.set(`${target.relationTo}:${target.key}`, target)
  index.set(key, targets)
}

/**
 * Maps every name, alias and contact-stub key to the `people:<key>` or `sources:<key>` it names.
 * A stub is a tag note named like a contact or one of the contact's aliases; it points at that contact.
 */
export const buildLinkIndex = (
  people: PersonDraft[],
  sources: SourceDraft[],
  stubs: Array<{ name: string; aliases: string[] }>,
  warnings: Warnings,
) => {
  const index: LinkIndex = new Map()
  const byKey: LinkIndex = new Map()
  for (const person of people) {
    const target: SubjectRef = { relationTo: 'people', key: nameKey(person.name) }
    for (const key of personKeys(person)) {
      register(index, key, target)
      register(byKey, key, target)
    }
  }
  for (const source of sources) {
    for (const text of [source.title, ...source.aliases]) {
      register(index, nameKey(text), { relationTo: 'sources', key: nameKey(source.title) })
    }
  }
  for (const stub of stubs) {
    const targets = byKey.get(nameKey(stub.name))
    if (!targets) addWarning(warnings, 'CONTACT_STUB_UNRESOLVED')
    for (const target of targets?.values() ?? []) {
      for (const text of [stub.name, ...stub.aliases]) register(index, nameKey(text), target)
    }
  }
  return index
}

/** Subjects named by `targetKeys` in first-appearance order; keys naming no contact or source, or several, are counted and skipped. */
export const resolveSubjects = (targetKeys: string[], index: LinkIndex, warnings: Warnings) => {
  const subjects = new Map<string, SubjectRef>()
  for (const key of targetKeys) {
    const targets = [...(index.get(key)?.entries() ?? [])]
    if (targets.length > 1) addWarning(warnings, 'LINK_AMBIGUOUS')
    else if (targets[0]) subjects.set(targets[0][0], targets[0][1])
    else addWarning(warnings, 'LINK_NOT_SUBJECT')
  }
  return [...subjects.values()]
}
