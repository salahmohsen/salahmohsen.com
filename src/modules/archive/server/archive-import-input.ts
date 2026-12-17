import { readdir, readFile, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

import type { ImportArgs } from '../model/import-args'
import { ImportInputError } from '../model/import-plan'
import type { VaultFile } from '../model/obsidian-frontmatter'
import { parseObsidianVault, vaultPaths } from '../model/obsidian-vault'
import { timelineBundleSchema, timelinePlan } from '../model/timeline-bundle'

const posixPath = (path: string) => path.split(sep).join('/').normalize('NFC')

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'

const readText = (absolute: string, message: string) =>
  readFile(absolute, 'utf8').catch(() => {
    throw new ImportInputError(message)
  })

const notesIn = async (vault: string, folder: string, recursive = false) => {
  const entries = await readdir(join(vault, folder), { recursive, withFileTypes: true }).catch(
    (error: unknown) => {
      if (isMissing(error)) return []
      throw new ImportInputError('a vault folder cannot be read')
    },
  )
  return Promise.all(
    entries
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.md'))
      .map(async (entry) => {
        const absolute = join(entry.parentPath, entry.name)
        return {
          path: posixPath(relative(vault, absolute)),
          text: await readText(absolute, 'a vault note cannot be read'),
        }
      }),
  )
}

const noteAt = async (vault: string, path: string, message: string) => {
  const absolute = isAbsolute(path) ? path : resolve(vault, path)
  const text = await readText(absolute, message)
  return { path: posixPath(relative(vault, absolute)), text } satisfies VaultFile
}

const dreamIndexIn = async (vault: string) => {
  const absolute = resolve(vault, vaultPaths.dreamIndex)
  const text = await readFile(absolute, 'utf8').catch((error: unknown) => {
    if (isMissing(error)) return undefined
    throw new ImportInputError('the dream index cannot be read')
  })
  return text === undefined ? [] : [{ path: vaultPaths.dreamIndex, text } satisfies VaultFile]
}

/** Reads the vault named by `args` and parses it; throws an input error when the vault or an extra source file is unreadable. */
export const obsidianPlan = async (args: Extract<ImportArgs, { importer: 'obsidian' }>) => {
  const vault = resolve(args.vault)
  const isDirectory = (path: string) =>
    stat(path).then(
      (info) => info.isDirectory(),
      () => false,
    )
  if (!(await isDirectory(join(vault, vaultPaths.diary)))) {
    throw new ImportInputError('--vault has no diary folder')
  }
  const [contacts, stubs, books, diary, dreamIndex, extraSources] = await Promise.all([
    notesIn(vault, vaultPaths.contacts),
    notesIn(vault, vaultPaths.contactStubs),
    notesIn(vault, vaultPaths.books),
    notesIn(vault, vaultPaths.diary, true),
    dreamIndexIn(vault),
    Promise.all(
      args.extraSources.map(async ({ type, path }) => ({
        type,
        file: await noteAt(vault, path, 'an --extra-source-file cannot be read'),
      })),
    ),
  ])
  const files = [...contacts, ...stubs, ...books, ...diary, ...dreamIndex]
  return parseObsidianVault(files, extraSources, args.timeZone)
}

/** Reads and validates the timeline bundle file named by `args`. */
export const timelineImportPlan = async (args: Extract<ImportArgs, { importer: 'timeline' }>) => {
  const text = await readFile(resolve(args.bundle), 'utf8').catch(() => {
    throw new ImportInputError('--bundle cannot be read')
  })
  const json: unknown = (() => {
    try {
      return JSON.parse(text)
    } catch {
      throw new ImportInputError('--bundle is not valid JSON')
    }
  })()
  const parsed = timelineBundleSchema.safeParse(json)
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 10)
      .map((issue) => `${issue.path.join('.')}:${issue.code}`)
    throw new ImportInputError(`--bundle fails validation at ${issues.join(' ')}`)
  }
  return timelinePlan(parsed.data)
}
