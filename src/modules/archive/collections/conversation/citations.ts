import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { citationLimits, dashboardReplyLimit } from '../../model/conversation'
import { containsVerbatimExcerpt, normalizeForExcerpt } from '../../model/entry-text'
import { rereadOriginal } from '../access/read'
import { bounded, rejectCitation as reject, rejectDraft } from './failure'
import { extractPasted, type Pasted, prose, telegramProse } from './citations-prose'
import { references } from './sources'
import type { WebActions } from './web'

export const dashboardLimits = { draft: dashboardReplyLimit, answer: dashboardReplyLimit }

export const citationGuide = `Use plain conversation without tools for ordinary turns, including follow-ups that need no archive claims. Never make archive claims or supply references in that mode. Reopen evidence this turn even for a follow-up about an earlier reading.
After any tool, answer only with JSON. If insufficient, return {"insufficient":true}. Otherwise return {"claims":[{"text":"one point in your own words","sources":[{"handle":"from reread_original","anchor":"exact distinctive words"}]}]}.
Lead with a direct answer. Give each substantial point its own short paragraph without line breaks and just the passages that bear on it. Write as a conversation. Attribute reports, distinguish a quoted speaker from the writer and leave unknown speakers unknown. Signal your own interpretation and say what remains open. Preserve conditions, changes of mind and contrary accounts with their own evidence. Don't invent agreement or infer a negative from silence. A nearby mention is not support. Narrow or omit unsupported points.
Copy a short unique phrase verbatim (up to 240 characters) from each relevant passage. Never cite search or browse results. The site adds references and dates. In claim text use plain prose. Counts, years, ranges, dates, decimals, percentages, times and parentheses are fine. Follow a prose colon with a space. No attributed direct quotes, source labels, IDs, unprompted links, markup or copied text.`

const source = z.strictObject({
  handle: z.uuid(),
  anchor: z
    .string()
    .max(240)
    .regex(/[\p{L}\p{N}]/u),
})
const claim = z.strictObject({
  text: z.string().trim().min(1),
  sources: z.array(source).min(1).max(citationLimits.perClaim),
})
const insufficient = z.strictObject({ insufficient: z.literal(true) })
const draft = z
  .strictObject({
    claims: z.array(claim).min(1).max(citationLimits.claims).optional(),
    external: z.string().trim().min(1).optional(),
  })
  .refine((item) => item.claims ?? item.external)

type Passage = ReturnType<typeof rereadOriginal>
type Rows = Parameters<typeof rereadOriginal>[0]

function parseDraft(text: string) {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return reject('json_parse')
  }
  if (insufficient.safeParse(value).success) return null
  const result = draft.safeParse(value)
  return result.success ? result.data : rejectDraft(result.error.issues)
}

function hasCopiedSpan(text: string, passage: string) {
  const words = normalizeForExcerpt(text).split(' ')
  const original = normalizeForExcerpt(passage)
  for (let start = 0; start + 8 <= words.length; start++) {
    const phrase = words.slice(start, start + 8).join(' ')
    if (phrase.length >= 40 && original.includes(phrase)) return true
  }
  return false
}

function copiesPassage(text: string, passage: string) {
  return containsVerbatimExcerpt(text, passage) || hasCopiedSpan(text, passage)
}

export class Citations {
  private readonly opened = new Map<string, Passage>()
  readonly limits

  constructor(
    private readonly multipart: boolean,
    private readonly web?: WebActions,
  ) {
    this.limits = multipart ? { draft: 48000, answer: 32768 } : dashboardLimits
  }

  open(passage: Passage) {
    if (!passage.passage.trim()) return passage
    const handle = randomUUID()
    this.opened.set(handle, passage)
    return { ...passage, handle }
  }

  private locate(ref: z.infer<typeof source>, rows: Rows) {
    const opened = this.opened.get(ref.handle) ?? reject('handle_not_opened')
    const row = rereadOriginal(rows, opened)
    const { offset, passage } = row
    if (passage !== opened.passage) return reject('passage_changed')
    const { anchor } = ref
    const index = passage.indexOf(anchor)
    if (index < 0 || /\p{Cs}/u.test(anchor)) return reject('anchor_not_found')
    if (index !== passage.lastIndexOf(anchor)) return reject('anchor_not_unique')
    const start = offset + Array.from(passage.slice(0, index)).length
    const end = start + Array.from(anchor).length
    return { row, start, end }
  }

  release(text: string, rows: Rows, usedTools: boolean, question: string) {
    if (!usedTools) {
      const answer = bounded(text, this.limits.answer, 'rendered_length')
      return { answer: prose(this.multipart ? telegramProse(answer) : answer) }
    }
    const result = parseDraft(bounded(text, this.limits.draft, 'draft_length'))
    const locale = /\p{Script=Arabic}/u.test(question) ? 'ar' : 'en'
    const arabic = locale === 'ar'
    const prefix = this.web?.notice(arabic)
    if (!result) {
      const answer = arabic
        ? 'اللي قريته مش كفاية عشان أجاوب. ممكن نضيّق السؤال؟'
        : 'I couldn’t find enough evidence to answer. Could we narrow the question?'
      return { answer: prefix ?? answer }
    }
    const pasted = extractPasted(question)
    const external = this.external(result.external, arabic, pasted)
    const context = [prefix, external].filter(Boolean).join('\n\n')
    if (!result.claims) return { answer: bounded(context, this.limits.answer, 'rendered_length') }
    return this.format(this.verify(result.claims, rows, pasted), locale, context)
  }

  private external(text: string | undefined, arabic: boolean, pasted: Pasted) {
    if (!text) return ''
    if (!this.web?.available) return reject('external_unavailable')
    for (const { passage } of this.opened.values()) {
      if (copiesPassage(text, passage) || containsVerbatimExcerpt(passage, text))
        return reject('external_copied')
    }
    return (arabic ? 'من الويب' : 'External web context') + '\n' + prose(text, pasted)
  }

  private verify(claims: z.infer<typeof claim>[], rows: Rows, pasted: Pasted) {
    const sources = claims.flatMap((claim) => claim.sources)
    if (sources.length > citationLimits.pairs) return reject('too_many_source_pairs')
    const reading = claims.map(({ text }) => prose(text, pasted)).join(' ')
    if (sources.some(({ anchor }) => containsVerbatimExcerpt(reading, anchor)))
      return reject('source_copied')
    for (const { passage } of this.opened.values()) {
      const copied = claims.some(({ text }) => containsVerbatimExcerpt(passage, text))
      if (copied || copiesPassage(reading, passage)) return reject('source_copied')
    }
    return claims.map(({ text, sources }) => ({
      text,
      sources: sources.map((ref) => this.locate(ref, rows)),
    }))
  }

  private format(claims: Parameters<typeof references>[0], locale: 'ar' | 'en', context: string) {
    const arabic = locale === 'ar'
    const { reading, lines, sources, locations } = references(claims, arabic)
    if (sources.length > citationLimits.entries) return reject('too_many_originals')
    const intro = [context, reading, arabic ? 'المقاطع اللي راجعتها' : 'Passages checked']
      .filter(Boolean)
      .join('\n\n')
    const answer = bounded([intro, ...lines].join('\n'), this.limits.answer, 'rendered_length')
    const grouped = [intro, ...sources.map((s) => s.label + '\n' + s.detail)].join('\n')
    if (grouped.length > this.limits.answer) return { answer }
    return { answer, grouped, locations, evidence: { intro, locale, sources } }
  }
}
