import { convertMarkdownToLexical, editorConfigFactory } from '@payloadcms/richtext-lexical'
import type { Payload, RichTextField } from 'payload'

import { relationId, rewriteLinks } from '../model/entry-links'
import { ImportStateError, type LinkTarget, type MarkdownBlock } from '../model/import-plan'

type LexicalChild = { type?: string; children?: unknown[] }

const linebreak = { type: 'linebreak', version: 1 } as const

const isParagraph = (node: LexicalChild) => node.type === 'paragraph'

const joinParagraphs = (paragraphs: LexicalChild[]) => {
  const [first] = paragraphs
  if (!first) return []
  const children = paragraphs.flatMap((paragraph, at) => [
    ...(at === 0 ? [] : [linebreak]),
    ...(paragraph.children ?? []),
  ])
  return [{ ...first, children }]
}

/** Converts prepared Markdown blocks to the `Entries.body` Lexical state, with single line breaks kept as `linebreak` nodes inside one paragraph. */
export const entryBodyConverter = (payload: Payload) => {
  const field = payload.collections.entries.config.flattenedFields.find(
    (candidate) => candidate.name === 'body',
  )
  if (field?.type !== 'richText')
    throw new ImportStateError('Entries.body is not a rich text field')
  const editorConfig = editorConfigFactory.fromField({ field: field as RichTextField })
  const convert = (markdown: string) =>
    convertMarkdownToLexical({ editorConfig, markdown }).root.children as unknown as LexicalChild[]
  const blockNodes = (block: MarkdownBlock) => {
    if (block.type === 'markdown') return convert(block.text)
    const nodes = convert(block.text.split('\n').join('\n\n'))
    return nodes.every(isParagraph) ? joinParagraphs(nodes) : nodes
  }
  return (blocks: MarkdownBlock[]) => ({
    root: {
      type: 'root',
      version: 1,
      direction: null,
      format: '',
      indent: 0,
      children: blocks.flatMap(blockNodes),
    },
  })
}

const withoutLinkIds: (node: unknown) => unknown = (node) => {
  if (Array.isArray(node)) return node.map(withoutLinkIds)
  if (typeof node !== 'object' || node === null) return node
  const isLink = (node as { type?: unknown }).type === 'link'
  const entries = Object.entries(node)
    .filter(([key, value]) => value !== undefined && !(isLink && key === 'id'))
    .map(([key, value]) => [key, key === 'fields' && isLink ? scalarDoc(value) : value] as const)
  return Object.fromEntries(entries.map(([key, value]) => [key, withoutLinkIds(value)]))
}

const scalarDoc = (fields: unknown) => {
  const doc = (fields as { doc?: { value?: unknown } | null } | null)?.doc
  return typeof doc === 'object' && doc !== null
    ? { ...(fields as object), doc: { ...doc, value: relationId(doc.value) } }
    : fields
}

const sortedJson: (value: unknown) => string = (value) => {
  if (Array.isArray(value)) return `[${value.map(sortedJson).join(',')}]`
  if (typeof value !== 'object' || value === null) return JSON.stringify(value)
  const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))
  return `{${entries.map(([key, child]) => `${JSON.stringify(key)}:${sortedJson(child)}`).join(',')}}`
}

/** Canonical text of a Lexical state for comparison: key order, the random `id` of link nodes, and populated against scalar link targets do not matter. */
export const bodyKey = (body: unknown) => sortedJson(withoutLinkIds(body))

const placeholder = /^obsidian-link:(\d+)$/

/** The entry body of `draft`: Markdown converted, then each `obsidian-link:<n>` placeholder made an internal link to the resolved id, or unwrapped to its text. */
export const draftBody = (
  convert: (blocks: MarkdownBlock[]) => unknown,
  draft: { blocks: MarkdownBlock[]; links: Array<LinkTarget | null> },
  resolveId: (target: LinkTarget) => number | string | undefined,
) =>
  rewriteLinks(convert(draft.blocks), (fields) => {
    const at = placeholder.exec(String(fields.url ?? ''))
    if (!at) return fields
    const target = draft.links[Number(at[1])]
    const id = target ? resolveId(target) : undefined
    return target === null || target === undefined || id === undefined
      ? null
      : { linkType: 'internal', newTab: false, doc: { relationTo: target.relationTo, value: id } }
  })
