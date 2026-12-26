import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { containsVerbatimExcerpt } from '../../model/entry-text'
import { rereadOriginal } from '../access/read'
import { ConversationError } from '../error'
import { references } from './sources'

const maxSources = 11
export const dashboardLimits = { draft: 4000, answer: 4000 } as const

export const citationGuide = `Use plain conversation without tools for ordinary turns, including follow-ups that need no archive claims. Never make archive claims or supply references in that mode. Reopen evidence this turn even for a follow-up about an earlier reading.
After any tool, answer only with JSON. If insufficient, return {"insufficient":true}. Otherwise return {"claims":[{"text":"one point in your own words","sources":[{"handle":"from reread_original","anchor":"exact distinctive words"}]}]}.
Lead with a direct answer. Give each substantial point its own short paragraph without line breaks and just the passages that bear on it. Write as a conversation, without labels. Attribute reports, distinguish a quoted speaker from the writer and leave unknown speakers unknown. Signal your own interpretation and say what remains open. Preserve conditions, changes of mind and contrary accounts with their own evidence. Don't invent agreement or infer a negative from silence. A nearby mention is not support. Narrow or omit unsupported points.
Use at most ${maxSources} source pairs in total. Copy a short unique phrase verbatim (up to 240 characters) from each relevant passage. Never cite search or browse results. The site adds references and dates. In claim text use plain words, commas and sentence endings. No quotes, references, digits, dates, links, markup or copied text.
Prefer a comma or a new sentence. Use a colon only once in a single sentence with at least three plain English or Arabic words on each side, a single space after it and no other punctuation except the final period. Never use it for labels, sources or links.`

const source = z.strictObject({
  handle: z.uuid(),
  anchor: z
    .string()
    .max(240)
    .regex(/[\p{L}\p{N}]/u),
})
const claim = z.strictObject({
  text: z.string().trim().min(1),
  sources: z.array(source).min(1).max(maxSources),
})
const draft = z.union([
  z.strictObject({ insufficient: z.literal(true) }),
  z.strictObject({ claims: z.array(claim).min(1).max(maxSources) }),
])

type Passage = ReturnType<typeof rereadOriginal>
type Rows = Parameters<typeof rereadOriginal>[0]

function unavailable(): never {
  throw new Error('Unverified citation')
}

const locator =
  /(?:\b(?:entry|diary|note|source|citation|passage)\b|تدوين[هة]|يومي[هة]|يوميات|مدخل|مصدر|مقطع)\s*(?:(?:no\.?|number|id|رقم)\s*)?(?:[:=]|[-–—(]?\s*\p{N})/iu
const citationMarkup =
  /[#\[\]{}【】]|^\s*>|:\s*["'“‘«]|\b(?:entryId|writtenAt|occurredAt|reread_original|search_originals|browse_originals)\b/imu

const sectionHeading =
  /(^|\n\n)#{2,3} ([A-Za-z]+(?: [A-Za-z]+)*|[ء-غف-ي]+(?: [ء-غف-ي]+)*)(?=\n\n\p{L})/gu
const englishReference =
  /\b(?:entr(?:y|ies)|diar(?:y|ies)|notes|sources?|citations?|passages?|references?|originals?|bibliograph(?:y|ies)|footnotes?|id)\b/iu
const arabicReference =
  /تدوين|بي?بليو[جغ]رافيا|(?:يومي(?:[هة]|ات)?|مدخل|مداخل|مصدر|مصادر|مقطع|مقاطع|مرجع|مراجع|هامش|هوامش|حاشي[هة]|حواشي)(?:ي|ك|ه|ها|نا|هم|كم)?(?= |$)/u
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

const clause = /^(?:(?:[A-Za-z]+ ){2,}[A-Za-z]+|(?:[ء-غف-ي]+ ){2,}[ء-غف-ي]+)$/u
const scheme = /\b(?:https?|ftp|file|mailto|tel|sms|tg|data|javascript)$/iu
const internalApostrophe = /(?<=\p{L})['’](?=\p{L})/gu

function clauseWords(part: string) {
  return part.replace(/(?<=[ء-غف-ي])[\u064b-\u0652\u0670ـ]+/gu, '').replace(internalApostrophe, '')
}

function readingCharacters(text: string, plain: string) {
  if (!plain.includes(':')) return /^[\p{L}\p{Zs}.,!?،؛؟…–—-]+$/u.test(plain)
  const [lead, detail, extra] = text.replace(/\.$/u, '').split(': ').map(clauseWords)
  return (
    !!lead &&
    !!detail &&
    extra === undefined &&
    !scheme.test(lead) &&
    !noteLabel.test(lead) &&
    !inlineNote.test(detail) &&
    [lead, detail].every((part) => clause.test(part) && !referenceLabel(part))
  )
}

function prose(text: string, reading: boolean) {
  const plain = text
    .normalize('NFKC')
    .replace(/[\p{Cf}\p{M}ـ]/gu, '')
    .replace(internalApostrophe, '')
  if (locator.test(plain) || citationMarkup.test(plain)) return unavailable()
  if (
    reading &&
    (!readingCharacters(text, plain) ||
      !/\p{L}/u.test(plain) ||
      /\p{L}\.\p{L}{2}/u.test(plain) ||
      /\p{Bidi_Control}/u.test(text))
  )
    return unavailable()
  return text
}

function bounded(text: string, limit: number) {
  if (text.length > limit) throw new ConversationError('length')
  return text
}

export class Citations {
  private readonly opened = new Map<string, Passage>()

  private readonly limits

  constructor(private readonly multipart: boolean) {
    this.limits = multipart ? { draft: 48000, answer: 32768 } : dashboardLimits
  }

  open(passage: Passage) {
    if (!passage.passage.trim()) return passage
    const handle = randomUUID()
    this.opened.set(handle, passage)
    return { ...passage, handle }
  }

  private locate(ref: z.infer<typeof source>, rows: Rows) {
    const opened = this.opened.get(ref.handle) ?? unavailable()
    const row = rereadOriginal(rows, opened)
    const { offset, passage } = row
    if (passage !== opened.passage) return unavailable()
    const { anchor } = ref
    const index = passage.indexOf(anchor)
    if (index < 0 || index !== passage.lastIndexOf(anchor) || /\p{Cs}/u.test(anchor))
      return unavailable()
    const start = offset + Array.from(passage.slice(0, index)).length
    const end = start + Array.from(anchor).length
    return { row, start, end }
  }

  release(text: string, rows: Rows, usedTools: boolean, question: string) {
    if (!usedTools) {
      const answer = bounded(text, this.limits.answer)
      return { answer: prose(this.multipart ? telegramProse(answer) : answer, false) }
    }
    const result = draft.parse(JSON.parse(bounded(text, this.limits.draft)))
    const locale = /\p{Script=Arabic}/u.test(question) ? 'ar' : 'en'
    const arabic = locale === 'ar'
    if ('insufficient' in result)
      return {
        answer: arabic
          ? 'اللي قريته مش كفاية عشان أجاوب. ممكن نضيّق السؤال؟'
          : 'I couldn’t find enough evidence to answer. Could we narrow the question?',
      }
    return this.format(this.verify(result.claims, rows), locale)
  }

  private verify(claims: z.infer<typeof claim>[], rows: Rows) {
    const sources = claims.flatMap((claim) => claim.sources)
    if (sources.length > maxSources) return unavailable()
    const reading = claims.map(({ text }) => prose(text, true)).join(' ')
    if (sources.some(({ anchor }) => containsVerbatimExcerpt(reading, anchor))) return unavailable()
    for (const { passage } of this.opened.values()) {
      if (
        containsVerbatimExcerpt(reading, passage) ||
        claims.some(({ text }) => containsVerbatimExcerpt(passage, text))
      )
        return unavailable()
    }
    return claims.map(({ text, sources }) => ({
      text,
      sources: sources.map((ref) => this.locate(ref, rows)),
    }))
  }

  private format(claims: Parameters<typeof references>[0], locale: 'ar' | 'en') {
    const arabic = locale === 'ar'
    const { reading, lines, sources, locations } = references(claims, arabic)
    const intro = [reading, arabic ? 'المقاطع اللي راجعتها' : 'Passages checked'].join('\n\n')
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
