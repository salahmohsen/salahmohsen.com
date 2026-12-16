import { createHash } from 'node:crypto'

type FingerprintContent = {
  title?: string | null
  kind?: string | null
  body?: string | null
  language?: string | null
  occurredAt?: string | null
  datePrecision?: string | null
  sourceUrl?: string | null
}

const text = (value: string | null | undefined) =>
  (value ?? '').normalize('NFC').replaceAll('\r\n', '\n').trim()

const instant = (value: string | null | undefined) => (value ? new Date(value).toISOString() : '')

/** SHA-256 of the entry's content fields, normalized so equal content always yields the same hex digest. */
export const contentFingerprint = (content: FingerprintContent) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        text(content.title),
        text(content.kind),
        text(content.body),
        text(content.language),
        instant(content.occurredAt),
        text(content.datePrecision),
        text(content.sourceUrl),
      ]),
    )
    .digest('hex')
