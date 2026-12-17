import {
  deepStrings,
  fileStem,
  isReadme,
  splitFrontmatter,
  type VaultFile,
} from './obsidian-frontmatter'
import { nameKey } from './obsidian-links'
import { renderObsidianLinks } from './obsidian-markdown'
import { normalizeEntryText } from './entry-text'
import {
  addWarning,
  type PersonDraft,
  type SourceDraft,
  type SourceType,
  type Warnings,
} from './import-plan'

const cleanName = (stem: string) =>
  stem
    .normalize('NFC')
    .replace(/^\p{M}+/u, '')
    .trim()

const cleanAliases = (raw: unknown, name: string) => {
  const seen = new Set([nameKey(name)])
  const aliases: string[] = []
  for (const alias of deepStrings(raw).map((text) => text.normalize('NFC').trim())) {
    const key = nameKey(alias)
    if (key === '' || seen.has(key)) continue
    seen.add(key)
    aliases.push(alias)
  }
  return aliases
}

const visibleText = (markdown: string) => normalizeEntryText(renderObsidianLinks(markdown).text)

const namedNotes = (files: VaultFile[]) =>
  files
    .filter(({ path }) => !isReadme(path))
    .map((file) => ({
      name: cleanName(fileStem(file.path)),
      ...splitFrontmatter(file.text),
    }))

/** One person per contact note with an `aliases` key; a note without frontmatter is counted and skipped. */
export const parsePeople = (files: VaultFile[], warnings: Warnings) => {
  const people: PersonDraft[] = []
  const seen = new Set<string>()
  for (const { name, data, body } of namedNotes(files)) {
    if (!data || !('aliases' in data)) addWarning(warnings, 'CONTACT_NO_FRONTMATTER')
    else if (name === '' || seen.has(nameKey(name))) addWarning(warnings, 'CONTACT_DUPLICATE')
    else {
      seen.add(nameKey(name))
      people.push({
        name,
        aliases: cleanAliases(data.aliases, name),
        notes: visibleText(body) || null,
      })
    }
  }
  return people
}

/** Name and aliases of each contact tag note, which links point at instead of the contact note itself. */
export const parseContactStubs = (files: VaultFile[]) =>
  namedNotes(files).map(({ name, data }) => ({
    name,
    aliases: cleanAliases(data?.aliases, name),
  }))

const latinOnly = /^(?=.*\p{Script=Latin})[\p{Script=Latin}\p{N}\p{P}\p{S}\p{Z}]+$/u
const releaseFilename = /^(?<title>.+?) (?<year>\d{4}) - (?<creator>.+)$/

const sourceLanguage = (title: string, warnings: Warnings) => {
  if (latinOnly.test(title)) return 'en' as const
  addWarning(warnings, 'SOURCE_LANGUAGE_UNKNOWN')
  return null
}

/** One book per note under `Books`; creator comes from `author`, link syntax reduced to its text. */
export const parseBooks = (files: VaultFile[], warnings: Warnings) =>
  namedNotes(files).map(({ name: title, data }) => {
    const [author] = deepStrings(data?.author)
    return {
      title,
      type: 'book',
      creator: author ? renderObsidianLinks(author).text.trim() : null,
      aliases: cleanAliases(data?.aliases, title),
      language: sourceLanguage(title, warnings),
    } satisfies SourceDraft
  })

export type ExtraSourceFile = { type?: SourceType; file: VaultFile }

/** A source named `<title> <year> - <creator>.md`; the year and the note body have no field and are dropped. */
export const parseExtraSource = ({ type, file }: ExtraSourceFile, warnings: Warnings) => {
  const stem = cleanName(fileStem(file.path))
  const match = releaseFilename.exec(stem)
  addWarning(warnings, 'SOURCE_FIELD_DROPPED')
  const title = match?.groups?.title?.trim() ?? stem
  return {
    title,
    type: type ?? (match ? 'film' : 'other'),
    creator: match?.groups?.creator?.trim() ?? null,
    aliases: [],
    language: sourceLanguage(title, warnings),
  } satisfies SourceDraft
}
