import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { containsVerbatimExcerpt } from '../../model/entry-text'
import { rereadOriginal } from '../access/read'
import { ConversationError } from '../error'

export const citationGuide = `Without tools, reply conversationally without archive references. Reopen evidence for each new turn.
After any tool, return only JSON. If evidence is insufficient, return {"insufficient":true}. Otherwise return {"reading":"your interpretation","sources":[{"handle":"from reread_original","anchor":"exact distinctive words"}]}.
Copy a short unique phrase verbatim (up to 240 characters) from each cited passage. Never cite search or browse results. The site locates the phrase and adds references and dates. In reading use only your own plain words with simple punctuation, no quotes, references, digits, dates, markup or copied text. State uncertainty and gaps, including unknown speakers.`

const source = z.strictObject({
  handle: z.uuid(),
  anchor: z
    .string()
    .max(240)
    .regex(/[\p{L}\p{N}]/u),
})
const draft = z.union([
  z.strictObject({ insufficient: z.literal(true) }),
  z.strictObject({ reading: z.string().trim().min(1), sources: z.array(source).min(1).max(11) }),
])

type Passage = ReturnType<typeof rereadOriginal>
type Rows = Parameters<typeof rereadOriginal>[0]

function eventDate(row: Passage, unknown: string) {
  const { occurredAt, datePrecision } = row
  if (!occurredAt || !datePrecision) return unknown
  switch (datePrecision) {
    case 'exact':
      return occurredAt.slice(0, 10)
    case 'month':
      return occurredAt.slice(0, 7)
    case 'year':
      return occurredAt.slice(0, 4)
    case 'circa':
      return '≈ ' + occurredAt.slice(0, 4)
    default:
      return unknown
  }
}

function reference(row: Passage, start: number, end: number, arabic: boolean) {
  const unknown = arabic ? 'غير معروف' : 'unknown'
  const written = row.writtenAt?.slice(0, 10) ?? unknown
  const event = eventDate(row, unknown)
  return arabic
    ? `تدوينة ${row.entryId} · المقطع [${start}, ${end}) · الكتابة ${written} · الحدث ${event}`
    : `Entry ${row.entryId} · passage [${start}, ${end}) · written ${written} · event ${event}`
}

function unavailable(): never {
  throw new Error('Unverified citation')
}

const locator =
  /(?:\b(?:entry|diary|note|source|citation|passage)\b|تدوين[هة]|يومي[هة]|يوميات|مدخل|مصدر|مقطع)\s*(?:(?:no\.?|number|id|رقم)\s*)?(?:[:=]|[-–—(]?\s*\p{N})/iu
const citationMarkup =
  /[#\[\]{}【】]|^\s*>|:\s*["'“‘«]|\b(?:entryId|writtenAt|occurredAt|reread_original|search_originals|browse_originals)\b/imu

const sectionHeading =
  /(^|\n\n)#{2,3} ([A-Za-z]+(?: [A-Za-z]+)*|[ء-غف-ي]+(?: [ء-غف-ي]+)*)(?=\n\n\p{L})/gu
const englishReferenceHeading =
  /\b(?:entr(?:y|ies)|diar(?:y|ies)|notes?|sources?|citations?|passages?|references?|originals?|bibliograph(?:y|ies)|footnotes?|id)\b/iu
const arabicReferenceHeading =
  /تدوين|يومي|بي?بليو[جغ]رافيا|(?:مدخل|مداخل|مصدر|مصادر|مقطع|مقاطع|مرجع|مراجع|هامش|هوامش|حاشي[هة]|حواشي)(?:ي|ك|ه|ها|نا|هم|كم)?(?= |$)/u

function telegramProse(text: string) {
  return text.replace(sectionHeading, (heading, gap: string, title: string) =>
    englishReferenceHeading.test(title) || arabicReferenceHeading.test(title)
      ? heading
      : gap + title,
  )
}

function prose(text: string, reading: boolean) {
  const plain = text
    .normalize('NFKC')
    .replace(/[\p{Cf}\p{M}ـ]/gu, '')
    .replace(/(?<=\p{L})['’](?=\p{L})/gu, '')
  if (locator.test(plain) || citationMarkup.test(plain)) return unavailable()
  if (reading && (!/^[\p{L}\s.,!?،؛؟…–—-]+$/u.test(plain) || /\p{Bidi_Control}/u.test(text)))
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
    this.limits = multipart ? { draft: 48000, answer: 32768 } : { draft: 4000, answer: 4000 }
  }

  open(passage: Passage) {
    if (!passage.passage.trim()) return passage
    const handle = randomUUID()
    this.opened.set(handle, passage)
    return { ...passage, handle }
  }

  private locate(ref: z.infer<typeof source>, rows: Rows, arabic: boolean) {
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
    return reference(row, start, end, arabic)
  }

  release(text: string, rows: Rows, usedTools: boolean, question: string) {
    if (!usedTools) {
      const answer = bounded(text, this.limits.answer)
      return prose(this.multipart ? telegramProse(answer) : answer, false)
    }
    const result = draft.parse(JSON.parse(bounded(text, this.limits.draft)))
    const arabic = /\p{Script=Arabic}/u.test(question)
    if ('insufficient' in result)
      return arabic
        ? 'اللي قريته مش كفاية عشان أجاوب. ممكن نضيّق السؤال؟'
        : 'I couldn’t find enough evidence to answer. Could we narrow the question?'
    const reading = prose(result.reading, true)
    if (result.sources.some(({ anchor }) => containsVerbatimExcerpt(reading, anchor)))
      return unavailable()
    const sources = result.sources.map((ref) => this.locate(ref, rows, arabic))
    for (const { passage } of this.opened.values()) {
      if (containsVerbatimExcerpt(reading, passage) || containsVerbatimExcerpt(passage, reading))
        return unavailable()
    }
    const answer = [
      (arabic ? 'قراءتي المحتملة' : 'My interpretation') + '\n' + reading,
      (arabic ? 'المقاطع اللي راجعتها' : 'Passages checked') + '\n' + sources.join('\n'),
    ].join('\n\n')
    return bounded(answer, this.limits.answer)
  }
}
