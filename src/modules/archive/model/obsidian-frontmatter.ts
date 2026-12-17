import { parse } from 'yaml'

import { ImportInputError } from './import-plan'

export type VaultFile = { path: string; text: string }

const block = /^\uFEFF?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/

const opening = /^\uFEFF?---[ \t]*(?:\r?\n|$)/

const readMapping = (yaml: string) => {
  let data: unknown
  try {
    data = parse(yaml)
  } catch {
    throw new ImportInputError('invalid YAML frontmatter')
  }
  if (data === null) return {}
  if (typeof data !== 'object' || Array.isArray(data)) {
    throw new ImportInputError('invalid YAML frontmatter')
  }
  return data as Record<string, unknown>
}

/**
 * Splits a note into its YAML frontmatter mapping (`undefined` when the note has no frontmatter fence) and its body.
 * A fenced block that is not closed, not valid YAML or not a mapping throws, so a broken block can never slip past an exclusion tag.
 */
export const splitFrontmatter = (text: string) => {
  const match = block.exec(text)
  if (!match && opening.test(text)) throw new ImportInputError('unclosed YAML frontmatter')
  if (!match) return { data: undefined, body: text.replace(/^\uFEFF/, '') }
  return { data: readMapping(match[1] ?? ''), body: text.slice(match[0].length) }
}

/** Every non-empty string inside a scalar or nested list, trimmed. */
export const deepStrings: (value: unknown) => string[] = (value) => {
  if (typeof value === 'string') return value.trim() === '' ? [] : [value.trim()]
  return Array.isArray(value) ? value.flatMap(deepStrings) : []
}

/** File name without folders and the `.md` extension, NFC. */
export const fileStem = (path: string) =>
  (path.split('/').pop() ?? path).replace(/\.md$/i, '').normalize('NFC')

export const isReadme = (path: string) => /(?:^|\/)readme\.md$/i.test(path)
