import type { PayloadRequest } from 'payload'
import { ENV } from 'varlock/env'
import { z } from 'zod'

import { volumeId, type ProviderAction } from '../../model/provider-request'
import { editionKeys, type Work } from './catalog'

const nonempty = z.string().trim().min(1)
const volume = z.object({
  id: volumeId,
  volumeInfo: z.object({
    title: nonempty,
    authors: z.array(z.string()).optional(),
    language: z.string().optional(),
    publisher: z.string().optional(),
    publishedDate: z.string().optional(),
    industryIdentifiers: z.array(z.object({ type: z.string(), identifier: z.string() })).optional(),
  }),
})
const screen = z.object({
  id: z.int().positive(),
  title: nonempty.optional(),
  name: nonempty.optional(),
  original_title: z.string().optional(),
  original_name: z.string().optional(),
  original_language: z.string().optional(),
  release_date: z.string().optional(),
  first_air_date: z.string().optional(),
})

export const attribution = {
  book: {
    label: 'Google Books search results',
    guidelines: 'https://developers.google.com/books/branding',
    display:
      'Use Powered by Google beside search and results. Keep provider order, separate from other results. Link every volume prominently.',
  },
  screen: {
    label: 'TMDB',
    guidelines: 'https://developer.themoviedb.org/docs/faq',
    display:
      'Show the approved TMDB logo in Credits with this notice. This product uses the TMDB API but is not endorsed or certified by TMDB.',
  },
}

const logos = {
  book: {
    page: attribution.book.guidelines,
    hosts: new Set([
      'developers.google.com',
      'books.google.com',
      'www.google.com',
      'www.gstatic.com',
    ]),
    pattern: /powered[_-]?by[_-]?(?:google)?/i,
  },
  screen: {
    page: 'https://www.themoviedb.org/about/logos-attribution',
    hosts: new Set(['www.themoviedb.org']),
    pattern: /\/logos\/v2\/blue_short[.-]/,
  },
}

export function brandImage(html: string, kind: keyof typeof logos) {
  const { page, hosts, pattern } = logos[kind]
  for (const [, src] of html.matchAll(/<(?:img|a)\s[^>]*?\b(?:src|href)=["']([^"']+)["']/gi)) {
    if (!src || !URL.canParse(src, page)) continue
    const url = new URL(src, page)
    if (
      !hosts.has(url.hostname) ||
      url.protocol !== 'https:' ||
      url.port ||
      url.username ||
      url.password
    )
      continue
    if (pattern.test(url.pathname) && /\.(?:svg|png|gif)$/i.test(url.pathname))
      return url.origin + url.pathname
  }
  throw new Error('Provider branding unavailable')
}

export const branding = async (type: Extract<ProviderAction, { action: 'branding' }>['type']) => {
  const kind = type === 'book' ? 'book' : 'screen'
  const response = await fetch(logos[kind].page, {
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error('Provider branding unavailable')
  return { image: brandImage(await response.text(), kind) }
}

const publicationYear = (date?: string) =>
  date && /^\d{4}/.test(date) ? Number(date.slice(0, 4)) : undefined

export const bookWork = (data: unknown) => {
  const { id, volumeInfo: info } = volume.parse(data)
  const codes = (info.industryIdentifiers ?? [])
    .filter((item) => ['ISBN_10', 'ISBN_13'].includes(item.type))
    .map((item) => item.identifier)
  return {
    type: 'book',
    provider: 'google-books',
    title: info.title,
    creator: info.authors?.join(', '),
    edition: {
      publisher: info.publisher,
      language: info.language,
      year: publicationYear(info.publishedDate),
    },
    identifiers: { googleBooksId: id, ...editionKeys(codes) },
    url: 'https://books.google.com/books?id=' + id,
  } satisfies Work
}

const screenWork = (data: unknown, type: 'film' | 'series') => {
  const item = screen.parse(data)
  const film = type === 'film'
  const id = String(item.id)
  return {
    type,
    provider: 'tmdb',
    title: nonempty.parse(film ? item.title : item.name),
    originalTitle: item.original_title ?? item.original_name,
    originalLanguage: item.original_language,
    identifiers: film ? { tmdbMovieId: id } : { tmdbShowId: id },
    edition: { year: publicationYear(item.release_date ?? item.first_air_date) },
    url: 'https://www.themoviedb.org/' + (film ? 'movie/' : 'tv/') + id,
  } satisfies Work
}

type Lookup = Extract<ProviderAction, { action: 'local' | 'external' | 'select' }>

export const localSearch = async (req: PayloadRequest, input: Lookup & { action: 'local' }) => {
  const value = input.query
  const fields = [
    'title',
    'creator',
    'aliases.value',
    'originalTitle',
    'identifiers.googleBooksId',
    'identifiers.goodreadsBookId',
  ]
  const { docs } = await req.payload.find({
    collection: 'sources',
    req,
    overrideAccess: false,
    depth: 0,
    joins: false,
    limit: 25,
    where: {
      type: { equals: input.type },
      or: [
        ...fields.map((key) => ({ [key]: { contains: value } })),
        ...['isbn10', 'isbn13'].map((key) => ({
          ['identifiers.' + key]: { equals: value.replaceAll(/[-\s]/g, '').toUpperCase() },
        })),
      ],
    },
    select: {
      type: true,
      title: true,
      creator: true,
      identifiers: true,
      edition: true,
      provenance: true,
    },
  })
  return { results: docs, attribution }
}

const get = async (url: URL, headers: Record<string, string>) => {
  const response = await fetch(url, {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if (response.status !== 200) throw new Error('Metadata unavailable')
  return response.json() as Promise<unknown>
}

export const externalLookup = async (input: Exclude<Lookup, { action: 'local' }>) => {
  const search = input.action === 'external'
  if (input.type === 'book') {
    const url = new URL(
      'https://www.googleapis.com/books/v1/volumes' + (search ? '' : '/' + input.id),
    )
    if (search) url.searchParams.set('q', input.query)
    const data = await get(url, { 'X-Goog-Api-Key': nonempty.parse(ENV.GOOGLE_BOOKS_API_KEY) })
    if (search)
      return {
        results: z
          .object({ items: z.array(volume).default([]) })
          .parse(data)
          .items.map(bookWork),
        attribution: attribution.book,
      }
    const work = bookWork(data)
    if (work.identifiers.googleBooksId !== input.id) throw new Error('Volume mismatch')
    return { work }
  }
  const path = input.type === 'film' ? 'movie' : 'tv'
  const suffix = search
    ? 'search/' + path
    : path +
      '/' +
      z
        .string()
        .regex(/^[1-9]\d*$/)
        .parse(input.id)
  const url = new URL('https://api.themoviedb.org/3/' + suffix)
  if (search) url.searchParams.set('query', input.query)
  const data = await get(url, { Authorization: 'Bearer ' + nonempty.parse(ENV.TMDB_READ_TOKEN) })
  const normalize = (row: unknown) => screenWork(row, input.type === 'film' ? 'film' : 'series')
  if (search)
    return {
      results: z
        .object({ results: z.array(screen) })
        .parse(data)
        .results.map(normalize),
      attribution: attribution.screen,
    }
  const work = normalize(data)
  if (!Object.values(work.identifiers).includes(input.id)) throw new Error('Media mismatch')
  return { work }
}
