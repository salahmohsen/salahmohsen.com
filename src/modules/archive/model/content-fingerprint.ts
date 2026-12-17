import { createHash } from 'node:crypto'

const textFields = ['title', 'kind', 'bodyText', 'language'] as const
const trailingFields = ['datePrecision', 'sourceUrl'] as const

type FingerprintField = (typeof textFields)[number] | (typeof trailingFields)[number] | 'occurredAt'

const text = (value: unknown) => {
  if (value == null) return ''
  if (typeof value !== 'string') return undefined
  return value.normalize('NFC').replaceAll('\r\n', '\n').trim()
}

const instant = (value: unknown) => {
  if (value == null || value === '') return ''
  if (typeof value !== 'string' && typeof value !== 'number' && !(value instanceof Date)) {
    return undefined
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

/**
 * SHA-256 of the entry's content fields, normalized so equal content always yields the same hex digest.
 * Returns `undefined` when a field has an invalid type or `occurredAt` is not a date, so Payload's own validation reports it.
 */
export const contentFingerprint = (content: Partial<Record<FingerprintField, unknown>>) => {
  const parts = [
    ...textFields.map((field) => text(content[field])),
    instant(content.occurredAt),
    ...trailingFields.map((field) => text(content[field])),
  ]
  if (parts.includes(undefined)) return undefined
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}
