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

export function references(located: Located[], arabic: boolean) {
  const lines = []
  const groups = new Map<number, { row: Passage; ranges: PassageRange[] }>()
  for (const { row, start, end } of located) {
    const { entryId } = row
    const range = { start, end }
    const prefix = arabic ? `تدوينة ${entryId} · المقطع` : `Entry ${entryId} · passage`
    lines.push([prefix, offsets(range), '·', dates(row, arabic)].join(' '))
    const group = groups.get(entryId) ?? { row, ranges: [] }
    if (!group.ranges.some((r) => r.start === start && r.end === end)) group.ranges.push(range)
    groups.set(entryId, group)
  }
  const locations: Location[] = []
  const sources = Array.from(groups, ([entryId, { row, ranges }]) => {
    const key = randomUUID()
    locations.push({ key, entryId, ranges })
    const name = names.get(row.kind)?.[arabic ? 1 : 0] ?? (arabic ? 'نص' : 'Entry')
    const label =
      `${name} ${entryId}` + (ranges.length > 1 ? ' · ' + count(ranges.length, arabic) : '')
    const detail =
      dates(row, arabic) +
      ' · ' +
      ranges.map((r) => (arabic ? '\u2066' + offsets(r) + '\u2069' : offsets(r))).join(' ')
    return { key, label, detail }
  })
  return { lines, locations, sources }
}
