import { createHash, createHmac } from 'node:crypto'
import { z } from 'zod'

import type { Activity, Work } from './catalog'

const id = z.union([z.string().regex(/^[1-9]\d*$/), z.int().positive().transform(String)])
const target = z.object({ ids: z.object({ trakt: id, tmdb: id.nullish() }) })
const title = z.string().trim().min(1)
const work = target.extend({ title })
const timestamp = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString())
const medium = z.discriminatedUnion('type', [
  z.object({ type: z.literal('movie'), movie: work }),
  z.object({ type: z.literal('show'), show: work }),
  z.object({
    type: z.literal('season'),
    show: work,
    season: target.extend({ number: z.int().nonnegative() }),
  }),
  z.object({
    type: z.literal('episode'),
    show: work,
    episode: target.extend({
      season: z.int().nonnegative(),
      number: z.int().positive(),
      title: title.nullish(),
    }),
  }),
])

const item = (media: z.infer<typeof medium>) => {
  switch (media.type) {
    case 'episode':
      return {
        id: media.episode.ids.trakt,
        seasonNumber: media.episode.season,
        episodeNumber: media.episode.number,
        episodeTitle: media.episode.title,
      }
    case 'season':
      return { id: media.season.ids.trakt, seasonNumber: media.season.number }
    case 'show':
      return { id: media.show.ids.trakt }
    case 'movie':
      return { id: media.movie.ids.trakt }
  }
}

const watched = z.object({ id, watched_at: timestamp })
const rated = z.object({ rating: z.int().min(1).max(10), rated_at: timestamp })
const ratingScopes = { show: 'work', movie: 'work', season: 'season', episode: 'episode' } as const
const activity = (
  data: unknown,
  type: keyof typeof ratingScopes,
  targetId: string,
  history: boolean,
) => {
  if (history) {
    if (type !== 'movie' && type !== 'episode') throw new Error('Unexpected history type')
    const row = watched.parse(data)
    return {
      externalEventKey: 'history:' + row.id,
      activity: 'watched',
      occurredAt: row.watched_at,
    } satisfies Activity
  }
  const row = rated.parse(data)
  return {
    externalEventKey: 'rating:' + type + ':' + targetId,
    activity: 'rated',
    ratingScope: ratingScopes[type],
    rating: row.rating,
    occurredAt: row.rated_at,
  } satisfies Activity
}

const streams = [
  'history',
  'ratings/movies',
  'ratings/shows',
  'ratings/seasons',
  'ratings/episodes',
] as const
type Stream = (typeof streams)[number]

const asRecord = (data: unknown, stream: Stream) => {
  const media = medium.parse(data)
  const movie = media.type === 'movie'
  const { ids, title } = movie ? media.movie : media.show
  const identifiers: Work['identifiers'] = movie
    ? { traktMovieId: ids.trakt }
    : { traktShowId: ids.trakt }
  if (ids.tmdb) identifiers[movie ? 'tmdbMovieId' : 'tmdbShowId'] = ids.tmdb
  const { id, ...episode } = item(media)
  if (stream !== 'history' && stream !== 'ratings/' + media.type + 's')
    throw new Error('Wrong ratings stream')
  const event = { ...activity(data, media.type, id, stream === 'history'), ...episode }
  const url = 'https://trakt.tv/' + (movie ? 'movies/' : 'shows/') + ids.trakt
  return {
    work: {
      type: movie ? 'film' : 'series',
      provider: 'trakt',
      title,
      identifiers,
      url,
    } satisfies Work,
    events: [event],
  }
}

const exactNumbers = (_key: string, value: unknown, context?: { source?: string }) =>
  typeof value === 'number' && !Number.isSafeInteger(value) ? context?.source : value

/** Consume the original JSON text before any history ID can round to a neighboring play. */
export const parsePage = (text: string, stream: Stream) => {
  const data: unknown = JSON.parse(text, exactNumbers)
  return z
    .array(z.unknown())
    .parse(data)
    .map((row) => asRecord(row, stream))
}

export const historyStart = (now: number, last?: number, full?: number) => {
  if (!last || !full || now - full >= 86400000 || now < last) return
  return new Date(last - 86400000).toISOString()
}

const pageSize = (response: Response, page: number) => {
  if (response.status !== 200 || response.headers.get('x-pagination-page') !== String(page))
    throw new Error('Incomplete Trakt response')
  return z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .parse(response.headers.get('x-pagination-item-count'))
}
/** Keep pagination validation and ID uniqueness common to all five streams. */
export const traktPages = () => {
  const records = new Map<string, ReturnType<typeof asRecord>>()
  const totals = new Map<Stream, { count: number; expected: number }>()
  const append = async (stream: Stream, page: number, response: Response) => {
    const expected = pageSize(response, page)
    const rows = parsePage(await response.text(), stream)
    const previous = totals.get(stream) ?? { count: 0, expected }
    const count = previous.count + rows.length
    if (previous.expected !== expected || count > expected || (!rows.length && count !== expected))
      throw new Error('Truncated Trakt stream')
    for (const row of rows) {
      const key = row.events[0]!.externalEventKey
      if (records.has(key)) throw new Error('Unstable pagination')
      records.set(key, row)
    }
    totals.set(stream, { count, expected })
    return rows.length > 0
  }
  return { append, records }
}

export const accountApproval = (
  key: string,
  account: string,
  apply: boolean,
  approval?: string,
) => {
  const receipt = createHmac('sha256', key)
    .update('archive:trakt:preview:' + account)
    .digest('hex')
  if (apply && approval !== receipt) throw new Error('Preview the current account first')
  return receipt
}

export const traktSnapshot = async (
  clientId: string,
  token: string,
  start?: string,
  expectedAccount?: string,
) => {
  const { records, append } = traktPages()
  const headers = {
    Authorization: 'Bearer ' + token,
    'trakt-api-key': clientId,
    'trakt-api-version': '2',
    'Content-Type': 'application/json',
  }
  const settings = await fetch('https://api.trakt.tv/users/settings', {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if (!settings.ok) throw new Error('Account unavailable')
  const { user } = z
    .object({ user: z.object({ ids: z.object({ uuid: title }) }) })
    .parse(await settings.json())
  const account = createHash('sha256').update(user.ids.uuid).digest('hex')
  if (expectedAccount && expectedAccount !== account) throw new Error('Account mismatch')
  const collect: (stream: Stream, page: number) => Promise<void> = async (stream, page) => {
    const url = new URL('https://api.trakt.tv/sync/' + stream)
    url.searchParams.set('page', String(page))
    url.searchParams.set('limit', '100')
    if (stream === 'history' && start) url.searchParams.set('start_at', start)
    const response = await fetch(url, {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    })
    if (await append(stream, page, response)) return collect(stream, page + 1)
  }
  await streams.reduce((done, stream) => done.then(() => collect(stream, 1)), Promise.resolve())
  return { records: [...records.values()], account }
}
