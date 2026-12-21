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

function reference(note: Library['notes'][number], entryId: number, lang: Language) {
  const unknown = lang === 'ar' ? 'غير معروف' : 'unknown'
  const { event, precision, written, body } = note
  const lengths = { year: 4, month: 7, exact: 10, circa: 4, undated: 0 }
  const date =
    (precision === 'circa' ? '≈ ' : '') + (event?.slice(0, lengths[precision]) || unknown)
  const span = `[0, ${Array.from(body).length})`
  return lang === 'ar'
    ? `تدوينة ${entryId} · المقطع ${span} · الكتابة المسجلة ${written ?? unknown} · السياق ${date}`
    : `Entry ${entryId} · passage ${span} · recorded writing ${written ?? unknown} · context ${date}`
}

function provenance(library: Library, opened: Trace['opened'], lines: string[], lang: Language) {
  const allowed = new Map(
    opened.map(({ entryId }) => [reference(library.notes[entryId - 1]!, entryId, lang), entryId]),
  )
  const cited = new Set<number>()
  let broken = 0
  for (const line of lines) {
    const entryId = allowed.get(line)
    if (entryId) cited.add(entryId)
    else broken++
  }
  return { cited, broken }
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
  item: Case,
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
  const [, claim, , , ...lines] = run.answer.split('\n')
  const { cited, broken } = provenance(library, opened, lines, lang)
  const useful = new Set(groups.flat())
  const missing = groups.length === 0
  const supported =
    !missing &&
    claim === item[lang][3] &&
    groups.every((group) => group.some((id) => cited.has(id)))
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
    broken: broken + Number(!abstained && !lines.length),
    citations: lines.length,
    offKey: [...cited].filter((id) => !useful.has(id)).length,
    reads,
    opens: run.trace.opened.length,
    clipped,
  }
}
