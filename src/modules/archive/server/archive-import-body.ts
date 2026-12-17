import { convertMarkdownToLexical, editorConfigFactory } from '@payloadcms/richtext-lexical'
import type { Payload, RichTextField } from 'payload'

import { ImportStateError, type MarkdownBlock } from '../model/import-plan'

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
  const entries = Object.entries(node).filter(
    ([key, value]) => value !== undefined && !(isLink && key === 'id'),
  )
  return Object.fromEntries(entries.map(([key, value]) => [key, withoutLinkIds(value)]))
}

const sortedJson: (value: unknown) => string = (value) => {
  if (Array.isArray(value)) return `[${value.map(sortedJson).join(',')}]`
  if (typeof value !== 'object' || value === null) return JSON.stringify(value)
  const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))
  return `{${entries.map(([key, child]) => `${JSON.stringify(key)}:${sortedJson(child)}`).join(',')}}`
}

/** Canonical text of a Lexical state for comparison: key order and the random `id` of link nodes do not matter. */
export const bodyKey = (body: unknown) => sortedJson(withoutLinkIds(body))
