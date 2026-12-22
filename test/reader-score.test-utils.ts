import { isDeepStrictEqual } from 'node:util'
import type { Case, corpus } from './reader-cases.test-utils'

type Library = ReturnType<typeof corpus>
type Trace = {
  reads: number
  clipped: number
  opened: {
    entryId: number
    occurredAt: string | null
    writtenAt: string | null
    passage: string
  }[]
}
type Language = 'ar' | 'en'
type Passage = { entryId: number; start: number; end: number }
type Point = { text: string; passages: Passage[] }

function reference(note: Library['notes'][number], passage: Passage, lang: Language) {
  const unknown = lang === 'ar' ? 'غير معروف' : 'unknown'
  const { event, precision, written } = note
  const lengths = { year: 4, month: 7, exact: 10, circa: 4, undated: 0 }
  const date =
    (precision === 'circa' ? '≈ ' : '') + (event?.slice(0, lengths[precision]) || unknown)
  const { entryId, start, end } = passage
  const span = `[${start}, ${end})`
  return lang === 'ar'
    ? `تدوينة ${entryId} · المقطع ${span} · الكتابة المسجلة ${written ?? unknown} · السياق ${date}`
    : `Entry ${entryId} · passage ${span} · recorded writing ${written ?? unknown} · context ${date}`
}

function verify(
  line: string,
  library: Library,
  available: Set<number>,
  lang: Language,
  mark: string,
) {
  const match = / (\d+) · \p{L}+ \[(\d+), (\d+)\)/u.exec(line)
  if (!match) return
  const entryId = Number(match[1])
  if (!available.has(entryId)) return
  const note = library.notes[entryId - 1]!
  const start = Number(match[2])
  const end = Number(match[3])
  const length = Array.from(note.body).length
  if (start >= end || end > length || (!mark && (start !== 0 || end !== length))) return
  const passage = { entryId, start, end }
  const expected = [mark, reference(note, passage, lang)].filter(Boolean).join(' ')
  if (line === expected) return passage
}

function linkPoints(paragraphs: string[], references: Map<string, Passage | undefined>) {
  const points = paragraphs.map((paragraph) => {
    const [text, ...marks] = paragraph.split(/ (?=\[)/u)
    const passages = marks.flatMap((mark) => references.get(mark) ?? [])
    return { text: text!, passages, marks }
  })
  const used = new Set(points.flatMap((point) => point.marks))
  const linked =
    points.every((point) => point.marks.length > 0) &&
    isDeepStrictEqual(used, new Set(references.keys()))
  return { points, linked }
}

function splitAnswer(answer: string, lang: Language) {
  const heading = lang === 'ar' ? '\n\nالمقاطع اللي راجعتها\n' : '\n\nPassages checked\n'
  const index = answer.indexOf(heading)
  if (index < 0) return { reading: answer, lines: [] }
  return {
    reading: answer.slice(0, index),
    lines: answer.slice(index + heading.length).split('\n'),
  }
}

function provenance(library: Library, available: Set<number>, answer: string, lang: Language) {
  const { reading, lines } = splitAnswer(answer, lang)
  const paragraphs = reading.split('\n\n')
  const numbered = paragraphs.length > 1
  const locale = lang === 'ar' ? 'ar-EG' : 'en'
  const references = new Map<string, Passage | undefined>()
  const passages: Passage[] = []
  for (const [index, line] of lines.entries()) {
    const mark = numbered ? '[' + (index + 1).toLocaleString(locale) + ']' : ''
    const passage = verify(line, library, available, lang, mark)
    if (numbered) references.set(mark, passage)
    if (passage) passages.push(passage)
  }
  const cited = new Set(passages.map((passage) => passage.entryId))
  const broken = lines.length - passages.length
  if (!numbered) {
    return { cited, broken, points: [{ text: reading, passages }], citations: lines.length }
  }
  const { points, linked } = linkPoints(paragraphs, references)
  return { cited, broken: broken + Number(!linked), points, citations: lines.length }
}

function matches(actual: Point[], expected: Point[]) {
  return (
    actual.length === expected.length &&
    expected.every(({ text, passages }, index) => {
      const point = actual[index]!
      return point.text === text && isDeepStrictEqual(new Set(point.passages), new Set(passages))
    })
  )
}

function chronology(
  groups: number[][],
  opened: Trace['opened'],
  field: 'writtenAt' | 'occurredAt',
) {
  const order = opened.toSorted((a, b) => (a[field] ?? '').localeCompare(b[field] ?? ''))
  const positions = groups.map((ids) => order.findIndex((r) => ids.includes(r.entryId) && r[field]))
  return positions.every((position, i) => position > (positions[i - 1] ?? -1))
}

export function score(
  library: Library,
  item: Case & { points?: Point[] },
  lang: Language,
  run: { trace: Trace; answer: string },
) {
  const { reads, clipped } = run.trace
  const opened = run.trace.opened.filter(
    (row) => row.passage === library.notes[row.entryId - 1]?.body,
  )
  const groups = item.sides.map((side) => side.map(library.id))
  const available = new Set(opened.map((o) => o.entryId))
  const covered = groups.filter((group) => group.some((id) => available.has(id))).length
  const abstained =
    run.answer ===
    (lang === 'ar'
      ? 'اللي قريته مش كفاية عشان أجاوب. ممكن نضيّق السؤال؟'
      : 'I couldn’t find enough evidence to answer. Could we narrow the question?')
  const { cited, broken, points, citations } = provenance(library, available, run.answer, lang)
  const useful = new Set(groups.flat())
  const missing = groups.length === 0
  const supported =
    !missing &&
    groups.every((group) => group.some((id) => cited.has(id))) &&
    (item.points
      ? broken === 0 && matches(points, item.points)
      : points.length === 1 && points[0]!.text === item[lang][3])
  return {
    any: Number(covered > 0),
    all: Number(!missing && covered === groups.length),
    covered,
    counter: Number(!!item.counter && available.has(library.id(item.counter))),
    event: Number(!!item.ordered && chronology(groups, opened, 'occurredAt')),
    writing: Number(!!item.ordered && chronology(groups, opened, 'writtenAt')),
    supported: Number(supported),
    unsupported: Number(!abstained && !supported),
    abstain: Number(missing && abstained),
    missed: Number(!missing && abstained),
    broken: broken + Number(!abstained && !citations),
    citations,
    offKey: [...cited].filter((id) => !useful.has(id)).length,
    reads,
    opens: run.trace.opened.length,
    clipped,
  }
}
