import { randomUUID } from 'node:crypto'
import type { PassageRange } from '../../model/conversation'
import type { rereadOriginal } from '../access/read'
import { sourceDates } from './time'

type Passage = ReturnType<typeof rereadOriginal>
type Located = PassageRange & { row: Passage }
export type Location = { key: string; entryId: number; ranges: PassageRange[] }

const names = new Map([
  ['note', ['Note', 'ملاحظة']],
  ['diary', ['Diary', 'يوميات']],
  ['reflection', ['Reflection', 'تأمّل']],
  ['poem', ['Poem', 'قصيدة']],
])

function count(n: number, arabic: boolean) {
  if (!arabic) return n + ' passages'
  if (n === 2) return 'مقطعين'
  return n.toLocaleString('ar-EG') + (n < 11 ? ' مقاطع' : ' مقطع')
}

function dates(row: Passage, arabic: boolean) {
  const unknown = arabic ? 'غير معروف' : 'unknown'
  const { writtenAt, occurredAt, datePrecision } = sourceDates(row)
  const date = occurredAt && datePrecision === 'circa' ? '≈ ' + occurredAt : (occurredAt ?? unknown)
  return arabic
    ? `الكتابة المسجلة ${writtenAt ?? unknown} · السياق ${date}`
    : `recorded writing ${writtenAt ?? unknown} · context ${date}`
}

const offsets = ({ start, end }: PassageRange) => `[${start}, ${end})`

type Claim = { text: string; sources: Located[] }
type Span = { range: PassageRange; mark: string }

function displaySpan({ range, mark }: Span, arabic: boolean) {
  const span = mark ? mark + ' ' + offsets(range) : offsets(range)
  return arabic ? '\u2066' + span + '\u2069' : span
}

export function references(claims: Claim[], arabic: boolean) {
  const lines: string[] = []
  const numbered = claims.length > 1
  const groups = new Map<number, { row: Passage; spans: Span[] }>()
  function cite({ row, start, end }: Located) {
    const { entryId } = row
    const group = groups.get(entryId) ?? { row, spans: [] }
    const prior = group.spans.find(({ range }) => range.start === start && range.end === end)
    if (prior) return prior.mark
    const range = { start, end }
    const mark = numbered
      ? '[' + (lines.length + 1).toLocaleString(arabic ? 'ar-EG' : 'en') + ']'
      : ''
    const prefix = arabic ? `تدوينة ${entryId} · المقطع` : `Entry ${entryId} · passage`
    lines.push([mark, prefix, offsets(range), '·', dates(row, arabic)].filter(Boolean).join(' '))
    group.spans.push({ range, mark })
    groups.set(entryId, group)
    return mark
  }
  const reading = claims
    .map(({ text, sources }) => {
      const marks = [...new Set(sources.map(cite))].join(' ')
      return marks ? text + ' ' + marks : text
    })
    .join('\n\n')
  const locations: Location[] = []
  const sources = Array.from(groups, ([entryId, { row, spans }]) => {
    const key = randomUUID()
    const ranges = spans.map(({ range }) => range)
    locations.push({ key, entryId, ranges })
    const name = names.get(row.kind)?.[arabic ? 1 : 0] ?? (arabic ? 'نص' : 'Entry')
    const label =
      `${name} ${entryId}` + (ranges.length > 1 ? ' · ' + count(ranges.length, arabic) : '')
    const detail =
      dates(row, arabic) + ' · ' + spans.map((span) => displaySpan(span, arabic)).join(' ')
    return { key, label, detail }
  })
  return { reading, lines, locations, sources }
}
