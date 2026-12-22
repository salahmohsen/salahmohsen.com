import type { Broker } from '@/modules/archive/collections/conversation/broker'
import type { Inference } from '@/modules/archive/collections/conversation/dialogue'
import type { rereadOriginal } from '@/modules/archive/collections/access/read'

type Hit = {
  entryId: number
  count: number
  occurredAt: string | null
  datePrecision: string | null
}
type Page = { matches: Hit[]; nextOffset: number | null }
type Opened = ReturnType<typeof rereadOriginal> & { handle: string }
type Strategy = 'first' | 'terms' | 'fusion' | 'events'
type Selection = Strategy | number[]

function extremes(hits: Hit[]) {
  const dated = hits
    .filter((h) => h.occurredAt && h.datePrecision !== 'undated')
    .sort((a, b) => a.occurredAt!.localeCompare(b.occurredAt!))
  const order: Hit[] = []
  while (dated.length) {
    order.push(dated.shift()!)
    if (dated.length) order.push(dated.pop()!)
  }
  return order.concat(hits.filter((h) => !h.occurredAt || h.datePrecision === 'undated'))
}

export function rank(strategy: Strategy, pages: Page[]) {
  const candidates = new Map<
    number,
    Hit & { arms: number; frequency: number; reciprocal: number }
  >()
  for (const { matches } of pages) {
    const ranked = matches.toSorted((a, b) => b.count - a.count)
    for (const hit of matches) {
      const item = candidates.get(hit.entryId) ?? { ...hit, arms: 0, frequency: 0, reciprocal: 0 }
      item.arms++
      item.frequency += hit.count
      item.reciprocal += 1 / (61 + ranked.indexOf(hit))
      candidates.set(hit.entryId, item)
    }
  }
  const items = [...candidates.values()]
  switch (strategy) {
    case 'first':
      return items
    case 'terms':
      return items.sort((a, b) => b.arms - a.arms || b.frequency - a.frequency)
    case 'fusion':
      return items.sort((a, b) => b.reciprocal - a.reciprocal)
    case 'events':
      return extremes(items)
  }
}

function select(plan: Selection, pages: Page[]) {
  return Array.isArray(plan) ? plan : rank(plan, pages).map((h) => h.entryId)
}

function respond(opened: Opened[], cues: string[], reading: string) {
  const overlaps = opened.filter(
    ({ passage }) => cues.filter((term) => passage.toLowerCase().includes(term)).length >= 2,
  )
  if (overlaps.length < 2) return { insufficient: true }
  const sources = opened.map(({ handle, passage }) => ({ handle, anchor: passage }))
  return { claims: [{ text: reading, sources }] }
}

export function simulation(plan: Selection, cues: string[], proposal: string) {
  const trace = { reads: 0, clipped: 0, opened: [] as Opened[] }
  const infer: Broker['infer'] = async (_, { steps, final }: Inference) => {
    const call = String(steps.length)
    const term = cues[steps.length]
    if (!Array.isArray(plan) && term) return { call, name: 'search_originals', input: { term } }
    const pages = steps.filter((s) => s.name === 'search_originals').map((s) => s.result as Page)
    const opened = steps.filter((s) => s.name === 'reread_original').map((s) => s.result as Opened)
    const entryId = select(plan, pages)[opened.length]
    if (!final && entryId) return { call, name: 'reread_original', input: { entryId } }
    trace.reads = steps.length
    trace.clipped = pages.filter((page) => page.nextOffset !== null).length
    trace.opened = opened
    return { answer: JSON.stringify(respond(opened, cues, proposal)) }
  }
  return { infer, trace }
}
