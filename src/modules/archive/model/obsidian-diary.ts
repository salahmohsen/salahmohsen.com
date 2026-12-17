import { posix } from 'node:path'

import { nameKey, resolveSubjects, type LinkIndex } from './obsidian-links'
import {
  deepStrings,
  fileStem,
  isReadme,
  splitFrontmatter,
  type VaultFile,
} from './obsidian-frontmatter'
import { linkBasename, prepareObsidianMarkdown, renderObsidianLinks } from './obsidian-markdown'
import {
  addWarning,
  mergeWarnings,
  type EntryDraft,
  type LinkTarget,
  type Warnings,
} from './import-plan'
import { wallClockToUtc } from './obsidian-timezone'

const excludedTags = new Set(['gmail-archive', 'generated-with-ai'])
const reviewTags = new Set(['handwritten-scan', 'transcribed-by-ai'])
const knownKeys = new Set(['tags', 'date', 'reference', 'aliases', 'photos'])
const timestamp =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ]|\s+-\s+)([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/

const isRealCalendarDay = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(year, month - 1, day))
  const real =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  return real
    ? `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    : undefined
}

/** `YYYY-MM-DD` of a diary file name (`YYYY-MM-DD`, `YYYY-M-D` or `D-M-YYYY`, optional `.en`), or `undefined` when it is no real day. */
export const diaryDay = (path: string) => {
  const stem = fileStem(path).replace(/\.en$/i, '')
  const year = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(stem)
  if (year) return isRealCalendarDay(Number(year[1]), Number(year[2]), Number(year[3]))
  const day = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(stem)
  return day ? isRealCalendarDay(Number(day[3]), Number(day[2]), Number(day[1])) : undefined
}

const writtenInstant = (value: unknown, timeZone: string) => {
  const match = typeof value === 'string' ? timestamp.exec(value.trim()) : null
  if (!match) return null
  const [, year = '', month = '', date = '', hour, minute, second = '00', fraction = '', zone] =
    match
  const day = isRealCalendarDay(Number(year), Number(month), Number(date))
  if (day === undefined) return null
  const local = `${day}T${hour}:${minute}:${second}${fraction}`
  const wallClock = Date.parse(`${local}Z`)
  if (Number.isNaN(wallClock)) return null
  const instant = zone
    ? Date.parse(`${local}${zone.replace(/^([+-]\d{2})(\d{2})$/, '$1:$2')}`)
    : wallClockToUtc(wallClock, timeZone)
  return Number.isNaN(instant) ? null : new Date(instant).toISOString()
}

const letters = (markdown: string) => {
  const text = markdown.replace(/\]\([^)]*\)/g, ']').replace(/https?:\/\/\S+/g, '')
  const arabic = text.match(/\p{Script=Arabic}/gu)?.length ?? 0
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0
  return { arabic, latin, total: arabic + latin }
}

const languageOf = (path: string, text: string) => {
  if (/\.en\.md$/i.test(path)) return 'en'
  const { arabic, latin, total } = letters(text)
  if (total === 0 || arabic / total > 0.9) return 'ar-eg'
  return latin / total > 0.9 ? 'en' : 'mixed'
}

const referenceNames = (reference: unknown) =>
  deepStrings(reference).flatMap((text) => {
    const linked = renderObsidianLinks(text).targetKeys
    return linked.length > 0 ? linked : [nameKey(linkBasename(text.split('|')[0] ?? text))]
  })

const kindOf = (references: string[], tags: string[], isIndexedDream: boolean) => {
  if (references.includes('poems')) return 'poem'
  if (isIndexedDream || references.includes('dreams')) return 'dream'
  return tags.includes('fiction') ? 'reflection' : 'diary'
}

const plainHeading = (heading: string) =>
  heading
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '$2')
    .replace(/(?<![\p{L}\p{N}*])\*(?=\S)(.+?)(?<=\S)\*(?![\p{L}\p{N}*])/gu, '$1')
    .replace(/(?<![\p{L}\p{N}_])_(?=\S)(.+?)(?<=\S)_(?![\p{L}\p{N}_])/gu, '$1')
    .trim()

const firstHeading = (text: string) => {
  const heading = /^#[ \t]+(.+?)[ \t#]*$/m.exec(text)?.[1]
  return heading === undefined ? undefined : plainHeading(heading) || undefined
}

const decodeHref = (href: string) => {
  try {
    return decodeURIComponent(href)
  } catch {
    return href
  }
}

/** Diary notes a `3- indexes/Dreams.md` index points at: links with a folder as normalized vault paths, links with a bare note name as names. */
export const parseDreamIndex = (index: VaultFile | undefined) => {
  const paths = new Set<string>()
  const names = new Set<string>()
  if (!index) return { paths, names }
  const add = (target: string, folder: string) => {
    const [file = ''] = decodeHref(target).replace(/\\/g, '/').split('#')
    if (!file.includes('/')) {
      const key = nameKey(linkBasename(file))
      if (key !== '') names.add(key)
      return
    }
    const note = /\.md$/i.test(file) ? file : `${file}.md`
    paths.add(posix.normalize(posix.join(folder, note)).normalize('NFC'))
  }
  for (const [, target = ''] of index.text.matchAll(/(?<!!)\[\[([^\]\n|]*)/g)) add(target, '')
  for (const [, href = ''] of index.text.matchAll(/\]\(([^()\s]+\.md(?:#[^()\s]*)?)\)/gi)) {
    add(href, posix.dirname(index.path))
  }
  return { paths, names }
}

export type DreamIndex = ReturnType<typeof parseDreamIndex>

type DiaryContext = { index: LinkIndex; dreams: DreamIndex; warnings: Warnings; timeZone: string }

const caseInsensitive = (data: Record<string, unknown>) => {
  const fields = new Map<string, unknown>()
  for (const [key, value] of Object.entries(data)) {
    const name = key.toLowerCase()
    if (!fields.has(name)) fields.set(name, value)
  }
  return fields
}

const warnIgnoredFrontmatter = (
  data: Record<string, unknown>,
  fields: Map<string, unknown>,
  warnings: Warnings,
) => {
  const hasUnknownKey = Object.keys(data).some((key) => !knownKeys.has(key.toLowerCase()))
  addWarning(warnings, 'DIARY_PHOTOS_IGNORED', deepStrings(fields.get('photos')).length > 0 ? 1 : 0)
  addWarning(warnings, 'DIARY_FRONTMATTER_IGNORED', hasUnknownKey ? 1 : 0)
}

/** One entry per diary note, or `undefined` when the note is excluded, has no valid date or no text. */
export const parseDiaryEntry = (file: VaultFile, context: DiaryContext) => {
  const { index, dreams, warnings, timeZone } = context
  const { data = {}, body } = splitFrontmatter(file.text)
  const fields = caseInsensitive(data)
  const tags = deepStrings(fields.get('tags')).map((tag) => tag.toLowerCase())
  const day = diaryDay(file.path)
  const excluded = tags.some((tag) => excludedTags.has(tag)) || fields.get('source') === 'gmail'
  if (excluded) addWarning(warnings, 'DIARY_EXCLUDED')
  if (!day) addWarning(warnings, 'DIARY_DATE_INVALID')
  if (excluded || !day) return undefined
  const prepared = prepareObsidianMarkdown(body)
  mergeWarnings(warnings, prepared.warnings)
  if (prepared.blocks.length === 0) {
    addWarning(warnings, 'DIARY_EMPTY_BODY')
    return undefined
  }
  warnIgnoredFrontmatter(data, fields, warnings)
  const references = referenceNames(fields.get('reference'))
  const title =
    deepStrings(fields.get('aliases'))[0] ?? firstHeading(renderObsidianLinks(body).text) ?? day
  const normalizedPath = file.path.normalize('NFC')
  const isIndexedDream =
    dreams.paths.has(normalizedPath) || dreams.names.has(nameKey(fileStem(file.path)))
  const draft = {
    importRef: `obsidian:${normalizedPath}`,
    title,
    kind: kindOf(references, tags, isIndexedDream),
    language: languageOf(file.path, prepared.blocks.map((block) => block.text).join('\n')),
    occurredAt: `${day}T00:00:00.000Z`,
    datePrecision: 'exact',
    writtenAt: writtenInstant(fields.get('date'), timeZone),
    needsReview: tags.some((tag) => reviewTags.has(tag)),
    blocks: prepared.blocks,
    subjects: resolveSubjects([...prepared.targetKeys, ...references], index, warnings),
    links: [] as Array<LinkTarget | null>,
  } satisfies EntryDraft
  return { draft, pending: prepared.targetKeys.map((key) => linkTarget(key, index)) }
}

type DiaryIndex = { stems: Map<string, Set<string>>; days: Map<string, Set<string>> }

const addTo = (map: Map<string, Set<string>>, key: string | undefined, importRef: string) => {
  if (key !== undefined) map.set(key, (map.get(key) ?? new Set()).add(importRef))
}

const diaryIndex = (drafts: Array<{ importRef: string }>) => {
  const index: DiaryIndex = { stems: new Map(), days: new Map() }
  for (const { importRef } of drafts) {
    const path = importRef.slice('obsidian:'.length)
    addTo(index.stems, nameKey(fileStem(path)), importRef)
    addTo(index.days, diaryDay(path), importRef)
  }
  return index
}

const only = (importRefs: Set<string> | undefined) => {
  const [importRef, ...rest] = importRefs ?? []
  return importRef !== undefined && rest.length === 0
    ? ({ relationTo: 'entries', importRef } satisfies LinkTarget)
    : null
}

const diaryTarget = (key: string, index: DiaryIndex) => {
  const stem = index.stems.get(key)
  return stem?.size ? only(stem) : only(index.days.get(diaryDay(key) ?? ''))
}

const linkTarget = (key: string, index: LinkIndex) => {
  const targets = [...(index.get(key)?.values() ?? [])]
  if (targets.length === 0) return { diaryKey: key }
  return targets.length === 1 ? targets[0]! : null
}

/**
 * One entry per diary note under `6- Diary/`, sorted by path; READMEs are ignored.
 * A link no contact or source names points at the one diary note whose file stem, or failing that whose date, it names.
 */
export const parseDiary = (files: VaultFile[], context: DiaryContext) => {
  const parsed = files
    .filter(({ path }) => !isReadme(path))
    .sort((a, b) => a.path.localeCompare(b.path))
    .flatMap((file) => parseDiaryEntry(file, context) ?? [])
  const index = diaryIndex(parsed.map(({ draft }) => draft))
  return parsed.map(({ draft, pending }) => ({
    ...draft,
    links: pending.map((link) =>
      link !== null && 'diaryKey' in link ? diaryTarget(link.diaryKey, index) : link,
    ),
  }))
}
