import type { CollectionSlug } from 'payload'
import type { Source } from '@/payload-types'
import { providerPath, providerRequest, type ProviderRequest } from '../model/provider-request'

export const recordUrl = (collection: CollectionSlug, id: number | 'create') =>
  '/admin/collections/' + collection + '/' + id

export async function post<T>(path: string, input: unknown, signal?: AbortSignal) {
  const response = await fetch('/api' + path, {
    method: 'POST',
    signal,
    cache: 'no-store',
    redirect: 'error',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!response.ok) throw new Error('Request failed')
  return response.json() as Promise<T>
}

export const provider = <T>(input: ProviderRequest) =>
  post<T>(providerPath, providerRequest.parse(input))

export const edition = (source: Pick<Source, 'creator' | 'edition' | 'identifiers'>) => {
  const { label, publisher, year, language, translator } = source.edition ?? {}
  const { isbn13, isbn10 } = source.identifiers ?? {}
  return [source.creator, label, publisher, year, language, translator, isbn13 ?? isbn10]
    .filter(Boolean)
    .join(' · ')
}
