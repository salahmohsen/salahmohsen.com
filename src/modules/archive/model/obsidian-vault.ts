import { parseDiary, parseDreamIndex } from './obsidian-diary'
import {
  parseBooks,
  parseContactStubs,
  parseExtraSource,
  parsePeople,
  type ExtraSourceFile,
} from './obsidian-contacts'
import type { VaultFile } from './obsidian-frontmatter'
import { buildLinkIndex } from './obsidian-links'
import type { ImportPlanInput, Warnings } from './import-plan'

const inFolder =
  (folder: string, recursive = false) =>
  (file: VaultFile) => {
    const path = file.path.normalize('NFC')
    if (!path.toLowerCase().endsWith('.md') || !path.startsWith(`${folder}/`)) return false
    return recursive || !path.slice(folder.length + 1).includes('/')
  }

/** Vault-relative folders and files the importer reads; everything else in the vault is ignored. */
export const vaultPaths = {
  contacts: 'Contacts',
  contactStubs: '2- Tags/Contacts',
  books: '1- Source Material/Books',
  diary: '6- Diary',
  dreamIndex: '3- indexes/Dreams.md',
} as const

/** The people, sources and diary entries of an Obsidian vault, given its readable notes as `{ path, text }` with `/` separators; a diary `Date` without an offset is read as wall-clock time in `timeZone`. */
export const parseObsidianVault = (
  files: VaultFile[],
  extraSources: ExtraSourceFile[],
  timeZone: string,
) => {
  const warnings: Warnings = {}
  const people = parsePeople(files.filter(inFolder(vaultPaths.contacts)), warnings)
  const sources = [
    ...parseBooks(files.filter(inFolder(vaultPaths.books)), warnings),
    ...extraSources.map((extra) => parseExtraSource(extra, warnings)),
  ]
  const stubs = parseContactStubs(files.filter(inFolder(vaultPaths.contactStubs)))
  const index = buildLinkIndex(people, sources, stubs, warnings)
  const dreams = parseDreamIndex(
    files.find(
      (file) => file.path.normalize('NFC').toLowerCase() === vaultPaths.dreamIndex.toLowerCase(),
    ),
  )
  const entries = parseDiary(files.filter(inFolder(vaultPaths.diary, true)), {
    index,
    dreams,
    warnings,
    timeZone,
  })
  return {
    people,
    sources,
    entries,
    chapters: [],
    lifeEvents: [],
    retiredEntryRefs: [],
    warnings,
  } satisfies ImportPlanInput
}
