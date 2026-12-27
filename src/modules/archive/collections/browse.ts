import { enrichWideEvent } from '@/core/server/evlog'
import type { Endpoint, PayloadRequest } from 'payload'
import { normalizeArabicSearch } from '../model/arabic-search'
import { cairoDay } from '../model/correspondence'
import { browsePath, filters, type Shelf, type Writing } from '../model/browse'
import { entryPhotos } from './entry-images'
import { denied, ownerRequest, reply } from './owner-request'
import type { Entry } from '@/payload-types'

type Text = Pick<
  Entry,
  'id' | 'title' | 'bodyText' | 'writtenAt' | 'occurredAt' | 'kind' | 'datePrecision'
>
const stamp = (item: Text) => item.occurredAt ?? item.writtenAt ?? ''
const order = (a: Text, b: Text) => stamp(b).localeCompare(stamp(a)) || b.id - a.id
const day = (item: Text) => item.occurredAt ?? cairoDay(item.writtenAt) ?? null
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
  precision: !item.occurredAt && item.writtenAt ? 'exact' : (item.datePrecision ?? null),
  ...opening(item),
})
async function summaries(req: PayloadRequest, items: Text[], pin?: number) {
  const ids = items
    .filter((item) => item.kind === 'diary' || item.id === pin)
    .map((item) => item.id)
  const photos = await entryPhotos(req, ids)
  return items.map((item) => ({ ...summary(item), photos: photos.get(item.id) }))
}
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
    const dateValue = day(item)
    const year = dateValue?.slice(0, 4)
    if (year && (!kind || item.kind === kind)) years[year] = (years[year] ?? 0) + 1
    if (!date || dateValue?.startsWith(date)) kinds[item.kind] = (kinds[item.kind] ?? 0) + 1
  }
  return { years, kinds }
}
const browse = async (req: PayloadRequest, filter: ReturnType<typeof filters.parse>) => {
  const { query, date, kind, oldest, page, pin } = filter
  const all = await writing(req)
  const words = normalizeArabicSearch(query)
  const scope = pin ? all.filter((item) => item.id === pin && item.kind !== 'correspondence') : all
  const matching = scope.filter(
    (item) => !words || normalizeArabicSearch(searchable(item)).includes(words),
  )
  const selected = matching
    .filter((item) => !kind || item.kind === kind)
    .filter((item) => !date || day(item)?.startsWith(date))
  const sorted = oldest ? selected.toReversed() : selected
  const limit = 20
  return {
    items: await summaries(req, sorted.slice((page - 1) * limit, page * limit), pin),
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
    handler: ownerRequest('browse', filters, browse, () => reply({ error: 'Search failed' }, 422)),
  },
  {
    path: browsePath,
    method: 'get',
    handler: async (req) => {
      enrichWideEvent({ archive: { route: 'browse', action: 'recent' } })
      if (req.user?.collection !== 'users') return denied()
      const recent = (await writing(req))
        .filter((item) => item.kind !== 'correspondence')
        .slice(0, 6)
      return reply({ items: await summaries(req, recent) })
    },
  },
]
