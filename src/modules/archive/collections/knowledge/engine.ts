import { createHash } from 'node:crypto'

export const engineVersion = 'archive-v2'

export const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')

export const claimIdentity = (entry: number, kind: string, statement: string) => [
  entry,
  kind,
  statement,
]
export const mentionIdentity = (
  entry: number,
  fingerprint: string,
  claim: number,
  excerpt: string,
) => [entry, fingerprint, claim, excerpt]
export const symmetricConnection = (type: string) => type === 'tension' || type === 'recurs'
export const connectionIdentity = (type: string, source: number, target: number) => [
  type,
  ...(symmetricConnection(type) ? [source, target].toSorted((a, b) => a - b) : [source, target]),
]

export const provenance = (model: string, inputFingerprint: string, identity: unknown) => ({
  version: engineVersion,
  model,
  inputFingerprint,
  generatedAt: new Date().toISOString(),
  idempotencyKey: digest(identity),
})
