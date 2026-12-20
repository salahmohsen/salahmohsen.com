import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'
import { z } from 'zod'
import { inTransaction, isoUtc, txRows } from '../db'
import { permitted } from './permits'
import type { Environment, scope } from '../../model/conversation'
import { digest } from '../knowledge/engine'
import { ArchiveToolError } from '../error'

export const unavailable = (): never => {
  throw new ArchiveToolError('unavailable')
}

export const serialized = <T>(req: PayloadRequest, work: () => Promise<T>, deadline?: number) =>
  inTransaction(req, async () => {
    if (deadline !== undefined) {
      const remaining = Math.min(2000, deadline - Date.now())
      if (remaining <= 0) return unavailable()
      await txRows(req, sql`SELECT set_config('statement_timeout', ${String(remaining)}, true)`)
    }
    await txRows(req, sql`SELECT pg_advisory_xact_lock(hashtext('archive.discoveries'))`)
    return work()
  })

export type Original = {
  id: number
  body: string
  kind: string
  language: string
  title: string
  writtenAt: string | null
  occurredAt: string | null
  datePrecision: string | null
  sourceUrl: string | null
  fingerprint: string
  updatedAt: string
  transaction: string
  relation: string
}

export const manifest = z
  .array(z.strictObject({ id: z.int().positive(), version: z.string() }))
  .min(1)
  .max(500)

const select = async (req: PayloadRequest, selection: number[] | z.infer<typeof scope>) => {
  const filter = Array.isArray(selection)
    ? sql`id IN ${selection}`
    : sql`(kind<>'diary' OR ${selection === 'with-diaries'})`
  const { rows } = await txRows<Original>(
    req,
    sql`
    SELECT id,xmin::text AS transaction,tableoid::text AS relation,body_text AS body,title,language,kind,date_precision AS "datePrecision",
      source_url AS "sourceUrl", processing_content_fingerprint AS fingerprint,
      ${isoUtc(sql`written_at`)} AS "writtenAt", ${isoUtc(sql`occurred_at`)} AS "occurredAt",
      ${isoUtc(sql`updated_at`)} AS "updatedAt"
    FROM entries WHERE ${filter} AND deleted_at IS NULL
      AND kind IN ('diary','reflection','note','poem') AND body_text IS NOT NULL
    ORDER BY id FOR SHARE`,
  )
  return new Map(rows.map((row) => [row.id, row]))
}

export const snapshot = (row: Original) => ({ id: row.id, version: digest(row) })

export const current = (rows: Map<number, Original>, dependencies: z.infer<typeof manifest>) =>
  dependencies.every(({ id, version }) => {
    const original = rows.get(id)
    return original && snapshot(original).version === version
  })

export const originals = (req: PayloadRequest, ids: number[]) => select(req, ids)

type Authority = {
  workspace: 'personal'
  revision: string
} & (
  | {
      actor: { agent: number }
      environment: 'invitation'
      purpose: 'read' | 'discover'
      scope: z.infer<typeof manifest>
    }
  | {
      actor: { owner: number }
      environment: Environment
      purpose: 'read'
      scope: z.infer<typeof scope>
    }
)

export async function scopedOriginals(req: PayloadRequest, authority: Authority) {
  const { scope, revision } = authority
  if (!permitted(revision)) return unavailable()
  const rows = await select(req, Array.isArray(scope) ? scope.map(({ id }) => id) : scope)
  if (!permitted(revision)) return unavailable()
  if (Array.isArray(scope) && !current(rows, scope))
    throw new ArchiveToolError('stale', { retry: false })
  return rows
}

export const literalMatches = (body: string, term: string) => {
  const literal = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  let count = 0
  const offsets: number[] = []
  for (const hit of body.matchAll(literal)) {
    count++
    if (count <= 20) offsets.push(Math.max(0, Array.from(body.slice(0, hit.index)).length - 300))
  }
  return { count, offsets }
}
