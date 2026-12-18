import { createHash } from 'node:crypto'

export const engineVersion = 'archive-v2'

export const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')

export const provenance = (model: string, inputFingerprint: string, identity: unknown) => ({
  version: engineVersion,
  model,
  inputFingerprint,
  generatedAt: new Date().toISOString(),
  idempotencyKey: digest(identity),
})
