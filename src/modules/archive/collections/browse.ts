import type { Endpoint, PayloadRequest } from 'payload'
import { normalizeArabicSearch } from '../model/arabic-search'
import { browsePath, filters, type Shelf, type Writing } from '../model/browse'
import { denied, ownerRequest, reply } from './owner-request'
import type { Entry } from '@/payload-types'

type Text = Pick<
  Entry,
  'id' | 'title' | 'bodyText' | 'writtenAt' | 'occurredAt' | 'kind' | 'datePrecision'
>
const day = (item: Text) => item.occurredAt ?? item.writtenAt ?? null
const order = (a: Text, b: Text) => (day(b) ?? '').localeCompare(day(a) ?? '') || b.id - a.id
const clip = (s: string) => Array.from(s).slice(0, 160).join('')
const opening = ({ title, bodyText, kind }: Text) => {
  if (kind === 'correspondence') return { title, excerpt: '' }
  const [first = '', second = ''] = (bodyText ?? '').split('\n').filter((line) => line.trim())
  const useFirst = /^\d{4}-\d\d-\d\d$/.test(title) && Boolean(first)
  return { title: useFirst ? clip(first) : title, excerpt: clip(useFirst ? second : first) }
}
const summary: (item: Text) => Writing = (item) => ({
  id: item.id,
  kind: item.kind,
  date: day(item),
  precision: item.datePrecision ?? null,
  ...opening(item),
})
const searchable = (item: Text) =>
  item.kind === 'correspondence' ? item.title : [item.title, item.bodyText].join(' ')
const writing = async (req: PayloadRequest) => {
  const { docs } = await req.payload.find({
    collection: 'entries',
    req,
    overrideAccess: false,
    pagination: false,
    depth: 0,
    joins: false,
    select: {
      title: true,
      kind: true,
      bodyText: true,
      occurredAt: true,
      writtenAt: true,
      datePrecision: true,
    },
  })
  return docs.toSorted(order)
}
function facets(items: Text[], { date, kind }: ReturnType<typeof filters.parse>) {
  const years: Shelf['years'] = {}
  const kinds: Shelf['kinds'] = {}
  for (const item of items) {
    const stamp = day(item)
    const year = stamp?.slice(0, 4)
    if (year && (!kind || item.kind === kind)) years[year] = (years[year] ?? 0) + 1
    if (!date || stamp?.startsWith(date)) kinds[item.kind] = (kinds[item.kind] ?? 0) + 1
  }
  return { years, kinds }
}
const browse = async (req: PayloadRequest, filter: ReturnType<typeof filters.parse>) => {
  const { query, date, kind, oldest, page } = filter
  const all = await writing(req)
  const words = normalizeArabicSearch(query)
  const matching = all.filter(
    (item) => !words || normalizeArabicSearch(searchable(item)).includes(words),
  )
  const selected = matching
    .filter((item) => !kind || item.kind === kind)
    .filter((item) => !date || day(item)?.startsWith(date))
  const sorted = oldest ? selected.toReversed() : selected
  const limit = 20
  return {
    items: sorted.slice((page - 1) * limit, page * limit).map(summary),
    page,
    total: selected.length,
    pages: Math.ceil(selected.length / limit),
    ...facets(matching, filter),
  } satisfies Shelf
}
export const browseEndpoints: Endpoint[] = [
  {
    path: browsePath,
    method: 'post',
    handler: ownerRequest(filters, browse, () => reply({ error: 'Search failed' }, 422)),
  },
  {
    path: browsePath,
    method: 'get',
    handler: async (req) => {
      if (req.user?.collection !== 'users') return denied()
      const recent = (await writing(req))
        .filter((item) => item.kind !== 'correspondence')
        .slice(0, 6)
      return reply({ items: recent.map(summary) })
    },
  },
]
