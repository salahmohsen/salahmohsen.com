type LexicalNode = {
  type?: unknown
  text?: unknown
  listType?: unknown
  start?: unknown
  children?: unknown
}

const blockTypes = new Set(['paragraph', 'heading', 'quote', 'list'])
const invisible = /[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g
const linePrefix = /^[ \t]*(?:#{1,6}|>|-|\d+\.)(?=[ \t]|$)[ \t]*/

const isNode = (value: unknown): value is LexicalNode => typeof value === 'object' && value !== null

const childrenOf = (node: LexicalNode) =>
  Array.isArray(node.children) ? node.children.filter(isNode) : []

const hasBlockChildren = (node: LexicalNode) =>
  childrenOf(node).some((child) => blockTypes.has(String(child.type)))

const inlineText: (node: LexicalNode) => string = (node) => {
  if (node.type === 'linebreak') return '\n'
  if (typeof node.text === 'string') return node.text
  return childrenOf(node).map(inlineText).join('')
}

const listLines: (list: LexicalNode, depth: number) => string[] = (list, depth) => {
  let number = typeof list.start === 'number' ? list.start : 1
  return childrenOf(list).flatMap((item) => {
    const nestedLists = childrenOf(item).filter((child) => child.type === 'list')
    const nested = nestedLists.flatMap((child) => listLines(child, depth + 1))
    const own = childrenOf(item).filter((child) => child.type !== 'list')
    if (own.length === 0) {
      if (nestedLists.length === 0 && list.listType === 'number') number++
      return nested
    }
    const marker = list.listType === 'number' ? `${number++}. ` : '- '
    return [`${'  '.repeat(depth)}${marker}${own.map(inlineText).join('')}`, ...nested]
  })
}

const blockLines: (node: LexicalNode) => string[] = (node) => {
  if (node.type === 'list') return listLines(node, 0)
  if (node.type === 'quote') {
    const inner = hasBlockChildren(node) ? childrenOf(node).flatMap(blockLines) : [inlineText(node)]
    return inner.flatMap((line) => line.split('\n')).map((line) => `> ${line}`)
  }
  if (node.type === 'heading') return [`## ${inlineText(node)}`]
  if (hasBlockChildren(node)) return childrenOf(node).flatMap(blockLines)
  if (node.type !== 'paragraph' && typeof node.text !== 'string' && !Array.isArray(node.children)) {
    return []
  }
  return [inlineText(node)]
}

/** NFC, LF line endings, no trailing whitespace per line, trimmed. Idempotent. */
export const normalizeEntryText = (text: string) =>
  text
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim()

/**
 * Canonical plain text of a Lexical editor state, or `undefined` when `body` is not one.
 * Headings of any level emit `## `, so heading size and inline formatting never change the text.
 */
export const extractEntryText = (body: unknown) => {
  const root = isNode(body) && 'root' in body ? body.root : undefined
  if (!isNode(root) || root.type !== 'root' || !Array.isArray(root.children)) return undefined
  return normalizeEntryText(childrenOf(root).flatMap(blockLines).join('\n'))
}

/** Whether a Lexical editor state holds any visible text; block prefixes and literal `1.` or `##` text count as content only when typed. */
export const hasEntryTextContent = (body: unknown) => {
  const root = isNode(body) && 'root' in body ? body.root : undefined
  if (!isNode(root) || root.type !== 'root') return false
  return childrenOf(root).some((child) => inlineText(child).replace(invisible, '').trim() !== '')
}

/** One paragraph per line of `normalizeEntryText(text)`; an empty line becomes an empty paragraph. */
export const plainTextToLexical = (text: string) => ({
  root: {
    type: 'root',
    version: 1,
    direction: null,
    format: '',
    indent: 0,
    children: normalizeEntryText(text)
      .split('\n')
      .map((line) => ({
        type: 'paragraph',
        version: 1,
        direction: null,
        format: '',
        indent: 0,
        textFormat: 0,
        textStyle: '',
        children:
          line === ''
            ? []
            : [
                {
                  type: 'text',
                  version: 1,
                  text: line,
                  format: 0,
                  style: '',
                  mode: 'normal',
                  detail: 0,
                },
              ],
      })),
  },
})

/** Text with bidi and zero-width marks, block prefixes and whitespace runs removed, for verbatim matching. */
export const normalizeForExcerpt = (text: string) =>
  text
    .replace(invisible, '')
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(linePrefix, ''))
    .join('\n')
    .replace(/\s+/g, ' ')
    .trim()

/** Whether `excerpt` appears verbatim in `entryText`, ignoring formatting marks, block prefixes and whitespace. */
export const containsVerbatimExcerpt = (entryText: string, excerpt: string) => {
  const needle = normalizeForExcerpt(excerpt)
  return needle !== '' && normalizeForExcerpt(entryText).includes(needle)
}
