import { normalizeArabicSearch } from './arabic-search'
import { addWarning, type MarkdownBlock, type Warnings } from './import-plan'

const embed = /!\[\[[^\]\n]*\]\]/g
const relativeImage = /!\[[^[\]\n]*\]\((?!(?:https?:|mailto:))[^()\s]*\)/gi
const link = /\[\[([^\]\n|]*)(?:\|([^\]\n]*))?\]\]|\[([^[\]\n]*)\]\(([^()\s]*)\)/g
const autolink = /<(https?:\/\/[^<>\s]+)>/g
const externalHref = /^(?:https?:|mailto:)/i
const footnote = /\[\^[^\]\n]+\]/g
const heading = /^(#{1,6})[ \t]+(.*)$/
const quote = /^[ \t]*>/
const listItem = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\S/
const thematicBreak = /^[ \t]{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/

const decode = (value: string) => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** Last path segment of a vault link target without heading, fragment or `.md`. */
export const linkBasename = (target: string) =>
  (decode(target).split('#')[0] ?? '')
    .replace(/\\/g, '/')
    .split('/')
    .pop()!
    .replace(/\.md$/i, '')
    .trim()

const placeholderHref = /^obsidian-link:\d+$/
const noteName = (href: string) => (/\.md(?:#.*)?$/i.test(decode(href)) ? linkBasename(href) : '')
const isKeptHref = (href: string) => externalHref.test(href) || placeholderHref.test(href)

const replaceObsidianLinks = (
  markdown: string,
  renderVaultLink: (display: string, index: number) => string,
) => {
  const targetKeys: string[] = []
  const warnings: Warnings = {}
  const target = (name: string, display: string) => {
    const key = normalizeArabicSearch(name)
    if (key === '') return display
    targetKeys.push(key)
    return renderVaultLink(display, targetKeys.length - 1)
  }
  const render = (match: string, ...groups: Array<string | undefined>) => {
    const [wiki, alias, label, href] = groups
    if (wiki !== undefined) {
      const name = linkBasename(wiki)
      return target(name, alias?.trim() ? alias.trim() : name)
    }
    if (isKeptHref(href ?? '')) return match
    const name = noteName(href ?? '')
    if (name === '') addWarning(warnings, 'LINK_MALFORMED')
    return name === '' ? (label ?? '') : target(name, label ?? '')
  }
  let text = markdown.replace(embed, '').replace(relativeImage, '').replace(autolink, '[$1]($1)')
  for (let pass = 0; pass < 4; pass++) {
    const next = text.replace(link, render)
    if (next === text) break
    text = next
  }
  return { text, targetKeys, warnings }
}

/**
 * Replaces Obsidian wikilinks and relative Markdown links by their visible text and lists the match key of every vault target.
 * `http(s)` and `mailto` links stay Markdown links, autolinks become links, embeds and relative images disappear.
 */
export const renderObsidianLinks = (markdown: string) =>
  replaceObsidianLinks(markdown, (display) => display)

/**
 * Like `renderObsidianLinks`, but each vault link keeps its text as a Markdown link to `obsidian-link:<n>`, `n` being its place in `targetKeys`.
 * Display text that holds brackets stays plain, because the Markdown converter would leave them literal.
 */
export const linkObsidianMarkdown = (markdown: string) =>
  replaceObsidianLinks(markdown, (display, index) =>
    /[[\]]/.test(display) ? display : `[${display}](obsidian-link:${index})`,
  )

export type PreparedMarkdown = { blocks: MarkdownBlock[]; targetKeys: string[]; warnings: Warnings }

const lineShapes = [
  ['break', thematicBreak],
  ['heading', heading],
  ['quote', quote],
  ['list', listItem],
] as const

const shapeOf = (line: string) => {
  if (line === '') return 'blank'
  const found = lineShapes.find(([, pattern]) => pattern.test(line))
  if (found) return found[0]
  return /^[ \t]/.test(line) ? 'indented' : 'prose'
}

const runOf = (shape: 'quote' | 'list' | 'indented' | 'prose', open: string | undefined) => {
  if (shape !== 'indented') return shape
  return open === 'list' ? 'list' : 'prose'
}

const headingBlock = (line: string) => {
  const [, marks = '', title = ''] = heading.exec(line) ?? []
  if (title.trim() === '') return []
  return [{ type: 'markdown', text: `${marks.length > 2 ? '###' : '##'} ${title.trim()}` } as const]
}

const boundaryBlocks = (shape: 'blank' | 'break' | 'heading', line: string, warnings: Warnings) => {
  if (shape === 'break') addWarning(warnings, 'MD_HR_DROPPED')
  return shape === 'heading' ? headingBlock(line) : []
}

/**
 * Splits Obsidian Markdown into blocks that `convertMarkdownToLexical` keeps faithfully:
 * blank lines separate blocks, adjacent prose lines stay one `prose` block, lists and quotes are runs,
 * `#` becomes `##`, `####` and deeper become `###`, thematic breaks are dropped and trailing hard-break marks are stripped.
 */
export const prepareObsidianMarkdown = (markdown: string) => {
  const rendered = linkObsidianMarkdown(markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'))
  const warnings = rendered.warnings
  addWarning(warnings, 'MD_FOOTNOTE_LITERAL', rendered.text.match(footnote)?.length ?? 0)
  const blocks: MarkdownBlock[] = []
  let open: { run: string; lines: string[] } | undefined
  const close = () => {
    if (open) {
      blocks.push({
        type: open.run === 'prose' ? 'prose' : 'markdown',
        text: open.lines.join('\n'),
      })
    }
    open = undefined
  }
  for (const raw of rendered.text.split('\n')) {
    const line = raw.replace(/\s+$/, '')
    const shape = shapeOf(line)
    if (shape === 'blank' || shape === 'break' || shape === 'heading') {
      close()
      blocks.push(...boundaryBlocks(shape, line, warnings))
      continue
    }
    const run = runOf(shape, open?.run)
    const text = run === 'prose' ? line.replace(/\\$/, '') : line
    if (open?.run === run) open.lines.push(text)
    else {
      close()
      open = { run, lines: [text] }
    }
  }
  close()
  return { blocks, targetKeys: rendered.targetKeys, warnings } satisfies PreparedMarkdown
}
