import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { citationLimits, dashboardReplyLimit } from '../../model/conversation'
import { containsVerbatimExcerpt } from '../../model/entry-text'
import { rereadOriginal } from '../access/read'
import { ConversationError } from '../error'
import { withhold } from './failure'
import { references } from './sources'
import type { WebActions } from './web'

export const dashboardLimits = { draft: dashboardReplyLimit, answer: dashboardReplyLimit }

export const citationGuide = `Use plain conversation without tools for ordinary turns, including follow-ups that need no archive claims. Never make archive claims or supply references in that mode. Reopen evidence this turn even for a follow-up about an earlier reading.
After any tool, answer only with JSON. If insufficient, return {"insufficient":true}. Otherwise return {"claims":[{"text":"one point in your own words","sources":[{"handle":"from reread_original","anchor":"exact distinctive words"}]}]}.
Lead with a direct answer. Give each substantial point its own short paragraph without line breaks and just the passages that bear on it. Write as a conversation. Attribute reports, distinguish a quoted speaker from the writer and leave unknown speakers unknown. Signal your own interpretation and say what remains open. Preserve conditions, changes of mind and contrary accounts with their own evidence. Don't invent agreement or infer a negative from silence. A nearby mention is not support. Narrow or omit unsupported points.
Copy a short unique phrase verbatim (up to 240 characters) from each relevant passage. Never cite search or browse results. The site adds references and dates. In claim text use plain prose. Counts and years are fine. Follow a prose colon with a space. No quotes, source labels, IDs, full numeric dates, links, markup or copied text.`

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
    return withhold('json_parse')
  }
  if (insufficient.safeParse(value).success) return null
  const result = draft.safeParse(value)
  if (result.success) return result.data
  for (const issue of result.error.issues) {
    if (issue.code === 'too_big' && issue.origin === 'array')
      return withhold(issue.path.at(-1) === 'claims' ? 'claim_limit' : 'claim_source_limit')
    if (issue.path.at(-1) === 'anchor') return withhold('anchor_missing')
    if (issue.path.at(-1) === 'handle') return withhold('handle_unknown')
  }
  return withhold('draft_schema')
}

const locator =
  /(?:\b(?:entry|diary|note|source|citation|passage)\b|تدوين[هة]|يومي[هة]|يوميات|مدخل|مصدر|مقطع)\s*(?:(?:no\.?|number|id|رقم)\s*)?(?:[:=]|[-–—(]?\s*\p{N})/iu
const reservedName =
  /\b(?:entryId|writtenAt|occurredAt|reread_original|search_originals|browse_originals)\b/iu
const citationMarkup = /[#\[\]{}【】]|^\s*>|:\s*["'“‘«]/mu

const sectionHeading =
  /(^|\n\n)#{2,3} ([A-Za-z]+(?: [A-Za-z]+)*|[ء-غف-ي]+(?: [ء-غف-ي]+)*)(?=\n\n\p{L})/gu
const englishReference =
  /\b(?:entr(?:y|ies)|diar(?:y|ies)|notes|sources?|citations?|passages?|references?|originals?|bibliograph(?:y|ies)|footnotes?|id)\b/iu
const arabicReference =
  /تدوين|بي?بليو[جغ]رافيا|(?:يومي(?:[هة]|ات)?|مدخل|مداخل|مصدر|مصادر|مقطع|مقاطع|مرجع|مراجع|هامش|هوامش|حاشي[هةت]|حواشي)(?:ي|ك|ه|ها|نا|هم|كم)?(?= |$)/u
const noteLabel = /\bnote\b/iu
const inlineNote = /^note\b|\bnote(?:$| (?:no|number)\b)/iu

function referenceLabel(text: string) {
  return englishReference.test(text) || arabicReference.test(text)
}

function telegramProse(text: string) {
  return text.replace(sectionHeading, (heading, gap: string, title: string) =>
    referenceLabel(title) || noteLabel.test(title) || title.includes('يومي')
      ? heading
      : gap + title,
  )
}

const scheme = /\b(?:https?|ftp|file|mailto|tel|sms|tg|data|javascript)\s*:/iu
const domain = /[\p{L}\p{N}]\.(?:\p{L}{2}|\p{N})/u
const identifier = /[\p{L}–—-]\p{N}|\p{N}[\p{L}–—-]/u
const field =
  /\b(?:claims?|handles?|ids?|urls?|offsets?|pages?|lines?|anchors?|keys?|locators?|links?|e)\b|صفحة|سطر|معرف|رابط/iu
const contraction = /\bI['’]d(?= [A-Za-z])/gu
const internalApostrophe = /(?<=\p{L})['’](?=\p{L})/gu

function reservedLocator(plain: string) {
  const tokens = plain.match(/\p{L}+|\p{N}+|:/gu) ?? []
  return tokens.some((label, index) => {
    const next = tokens[index + 1] ?? ''
    const value = /^(?:no|number|id|رقم)$/iu.test(next) ? tokens[index + 2] : next
    return (
      /^[:\p{N}]/u.test(value ?? '') &&
      (referenceLabel(label) || noteLabel.test(label) || field.test(label))
    )
  })
}

function checkColons(text: string, plain: string) {
  if (!plain.includes(':')) return
  if (/[^A-Za-zء-غف-ي0-9٠-٩ .,!?،؛؟…–—:-]/u.test(plain) || /[\p{Cf}：]|:(?! \S)/u.test(text))
    return withhold('claim_markup')
  const parts = plain.split(': ')
  if (
    referenceLabel(plain.replace(/[.,!?،؛؟…–—:-]/gu, ' ')) ||
    parts.slice(0, -1).some((part) => noteLabel.test(part)) ||
    inlineNote.test(parts.at(-1)!)
  )
    return withhold('claim_reserved_locator')
}

function checkReading(text: string, plain: string) {
  if (scheme.test(plain) || domain.test(plain)) return withhold('claim_url')
  if (identifier.test(plain) || reservedLocator(plain)) return withhold('claim_reserved_locator')
  if (
    !/^[\p{L}\p{Zs}0-9٠-٩:.,!?،؛؟…–—-]+$/u.test(plain) ||
    !/\p{L}/u.test(plain) ||
    /\p{Bidi_Control}/u.test(text)
  )
    return withhold('claim_markup')
  checkColons(text, plain)
}

function prose(text: string, reading: boolean) {
  const plain = (reading ? text.replace(contraction, 'I would') : text)
    .normalize('NFKC')
    .replace(/[\p{Cf}\p{M}ـ]/gu, '')
    .replace(internalApostrophe, '')
  if (locator.test(plain) || reservedName.test(plain)) return withhold('claim_reserved_locator')
  if (citationMarkup.test(plain)) return withhold('claim_markup')
  if (reading) checkReading(text, plain)
  return text
}

function bounded(text: string, limit: number) {
  if (text.length > limit) throw new ConversationError('length')
  return text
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
    const opened = this.opened.get(ref.handle) ?? withhold('handle_unknown')
    const row = rereadOriginal(rows, opened)
    const { offset, passage } = row
    if (passage !== opened.passage) return withhold('passage_changed')
    const { anchor } = ref
    const index = passage.indexOf(anchor)
    if (index < 0 || /\p{Cs}/u.test(anchor)) return withhold('anchor_missing')
    if (index !== passage.lastIndexOf(anchor)) return withhold('anchor_nonunique')
    const start = offset + Array.from(passage.slice(0, index)).length
    const end = start + Array.from(anchor).length
    return { row, start, end }
  }

  release(text: string, rows: Rows, usedTools: boolean, question: string) {
    if (!usedTools) {
      const answer = bounded(text, this.limits.answer)
      return { answer: prose(this.multipart ? telegramProse(answer) : answer, false) }
    }
    const result = parseDraft(bounded(text, this.limits.draft))
    const locale = /\p{Script=Arabic}/u.test(question) ? 'ar' : 'en'
    const arabic = locale === 'ar'
    const prefix = this.web?.notice(arabic)
    if (!result)
      return {
        answer:
          prefix ??
          (arabic
            ? 'اللي قريته مش كفاية عشان أجاوب. ممكن نضيّق السؤال؟'
            : 'I couldn’t find enough evidence to answer. Could we narrow the question?'),
      }
    const context = [prefix, this.external(result.external, arabic)].filter(Boolean).join('\n\n')
    if (!result.claims) return { answer: bounded(context, this.limits.answer) }
    return this.format(this.verify(result.claims, rows), locale, context)
  }

  private external(text: string | undefined, arabic: boolean) {
    if (!text) return ''
    if (!this.web?.available) return withhold('draft_schema')
    for (const { passage } of this.opened.values()) {
      if (containsVerbatimExcerpt(text, passage) || containsVerbatimExcerpt(passage, text))
        return withhold('claim_excerpt')
    }
    return (arabic ? 'من الويب' : 'External web context') + '\n' + prose(text, true)
  }

  private verify(claims: z.infer<typeof claim>[], rows: Rows) {
    const sources = claims.flatMap((claim) => claim.sources)
    if (sources.length > citationLimits.pairs) return withhold('source_pair_limit')
    const reading = claims.map(({ text }) => prose(text, true)).join(' ')
    if (sources.some(({ anchor }) => containsVerbatimExcerpt(reading, anchor)))
      return withhold('claim_excerpt')
    for (const { passage } of this.opened.values()) {
      if (
        containsVerbatimExcerpt(reading, passage) ||
        claims.some(({ text }) => containsVerbatimExcerpt(passage, text))
      )
        return withhold('claim_excerpt')
    }
    return claims.map(({ text, sources }) => ({
      text,
      sources: sources.map((ref) => this.locate(ref, rows)),
    }))
  }

  private format(claims: Parameters<typeof references>[0], locale: 'ar' | 'en', context: string) {
    const arabic = locale === 'ar'
    const { reading, lines, sources, locations } = references(claims, arabic)
    if (sources.length > citationLimits.entries) return withhold('draft_schema')
    const intro = [context, reading, arabic ? 'المقاطع اللي راجعتها' : 'Passages checked']
      .filter(Boolean)
      .join('\n\n')
    const answer = bounded([intro, ...lines].join('\n'), this.limits.answer)
    const grouped = [intro, ...sources.map((s) => s.label + '\n' + s.detail)].join('\n')
    if (grouped.length > this.limits.answer) return { answer }
    return {
      answer,
      grouped,
      locations,
      evidence: { intro, locale, sources },
    }
  }
}
