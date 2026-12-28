import { rereadOriginal } from '../access/read'
import { Citations } from './citations'
import type { WebActions } from './web'

export function garden() {
  return {
    id: 7,
    body: 'The seedlings sprouted before the storm. Two pots survived.',
    kind: 'diary',
    language: 'en',
    title: 'Pots',
    writtenAt: null,
    occurredAt: null,
    datePrecision: null,
    sourceUrl: null,
    fingerprint: 'test',
    updatedAt: '',
    transaction: '',
    relation: '',
  }
}

export function openedGarden(web?: WebActions, body = garden().body) {
  const rows = new Map([[7, { ...garden(), body }]])
  const citations = new Citations(true, web)
  const opened = citations.open(rereadOriginal(rows, { entryId: 7, offset: 0 }))
  if (!('handle' in opened)) throw new Error('Missing handle')
  return { rows, citations, opened }
}

export function reading(question = 'Garden?') {
  const { citations, opened } = openedGarden()
  const original = garden()
  return (text: string, body = original.body) => {
    const sources = [{ handle: opened.handle, anchor: 'before the storm' }]
    const draft = JSON.stringify({ claims: [{ text, sources }] })
    return citations.release(draft, new Map([[original.id, { ...original, body }]]), true, question)
  }
}
