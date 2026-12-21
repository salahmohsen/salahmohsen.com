import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'
import { z } from 'zod'
import { searchTokens } from '../../model/arabic-search'
import { planExtraction, quoted } from '../../model/extraction-plan'
import { shareSenderNames } from '../entry-links'
import { extractionInput } from '../../model/extraction-input'
import { txRows } from '../db'
import { offer, prepareProposal, suggest } from '../knowledge/discovery-evidence'
import { claimIdentity, digest } from '../knowledge/engine'
import { writeExtraction } from '../knowledge/extraction-writes'
import { groundedClaims } from '../knowledge/grounded'
import { originals, snapshot, unavailable, type Original } from '../access/originals'
import type { Scope } from '../knowledge/seed-graph'

const model = 'gpt-6.3-astra'
const fields = extractionInput.shape
const outputSchema = z.strictObject({
  claimsToCreate: fields.claimsToCreate.unwrap().max(4),
  mentionsToCreate: fields.mentionsToCreate.unwrap().max(8),
  connectionsToCreate: fields.connectionsToCreate.unwrap().max(3),
  offer: offer.omit({ model: true }).optional(),
})

const related = async (req: PayloadRequest, focus: Original, context: number[]) => {
  const tokens = searchTokens(focus.body).filter((t) => t.length >= 3)
  if (!tokens.length || !context.length) return []
  const hits = tokens.map(
    (token) => sql`CASE WHEN body_text ILIKE ${'%' + token + '%'} THEN 1 ELSE 0 END`,
  )
  const score = sql.join(hits, sql` + `)
  const { rows } = await txRows<{ id: number }>(
    req,
    sql`SELECT id FROM entries WHERE id IN ${context} AND id<>${focus.id}
 AND deleted_at IS NULL AND kind IN ('diary','reflection','note','poem')
 AND octet_length(body_text) BETWEEN 1 AND 4000 AND (${score})>0
 ORDER BY (${score}) DESC,id DESC LIMIT 2`,
  )
  return rows.map((row) => row.id)
}

const visible = ({
  id,
  body,
  kind,
  language,
  occurredAt,
  writtenAt,
  datePrecision,
  fingerprint,
}: Original) => ({ id, body, kind, language, occurredAt, writtenAt, datePrecision, fingerprint })

export const excludedBody = (body: string) => Buffer.byteLength(body) > 16000 || quoted(body, body)

export const packet = async (
  req: PayloadRequest,
  id: number,
  scope: { context: number[] } | { ids: number[] },
) => {
  const focus = (await originals(req, [id])).get(id)
  if (!focus || excludedBody(focus.body)) return
  const selected = 'ids' in scope ? scope.ids : [id, ...(await related(req, focus, scope.context))]
  const rows = await originals(req, selected)
  for (const [key, row] of rows) if (quoted(row.body, row.body)) rows.delete(key)
  const claims = (await groundedClaims(req, rows)).slice(0, 12)
  const reviews = await txRows(
    req,
    sql`SELECT revision FROM discoveries WHERE EXISTS (
    SELECT 1 FROM jsonb_array_elements(proposal->'dependencies') d WHERE (d->>'id')::int IN ${selected}
  ) ORDER BY id`,
  )
  const context = [...rows.values()].filter((r) => r.id !== id).map(visible)
  const data = { focus: visible(focus), context, claims }
  if (Buffer.byteLength(JSON.stringify(data)) > 32000) return
  return {
    ids: [...rows.keys()],
    revision: digest([[...rows.values()].map(snapshot), claims, reviews.rows]),
    data,
    rows,
  }
}

type Reading = NonNullable<Awaited<ReturnType<typeof packet>>>

const validate = (work: Reading, output: unknown) => {
  const { offer: reading, ...batch } = outputSchema.parse(output)
  const { focus, claims } = work.data
  const { plan, problems, invalidExcerpts } = planExtraction(
    { ...batch, lifeEventsToPropose: [] },
    focus.body,
    { kind: focus.kind, messages: [] },
  )
  if (problems.length || invalidExcerpts.length) return unavailable()
  if (plan.mentions.some((m) => m.voiceType !== 'self' || !m.stance || m.occurredAt))
    return unavailable()
  if (plan.references.claimIds.some((id) => !claims.some((c) => c.id === id))) return unavailable()
  if (plan.connections.some((c) => !('tempKey' in c.source || 'tempKey' in c.target)))
    return unavailable()
  if (reading && !reading.evidence.some((e) => e.entryId === focus.id && e.role === 'support'))
    return unavailable()
  const windows = [...work.rows.values()].map((row) => ({
    entryId: row.id,
    start: 0,
    end: Array.from(row.body).length,
  }))
  const proposal = reading
    ? prepareProposal(
        { ...reading, model },
        { windows, dependencies: [...work.rows.values()].map(snapshot) },
        work.rows,
      )
    : undefined
  return { plan, proposal }
}

const copied = (work: Reading, text: string) => {
  if (quoted(text, text) || /[\r\n@]|https?:/iu.test(text)) return true
  const normalized = text.normalize('NFKC').toLowerCase()
  return [...work.rows.values()].some((row) => {
    const body = row.body.normalize('NFKC').toLowerCase()
    if (body.includes(normalized)) return true
    return body
      .split(/(?<=[.!?؟])\s+|\n/u)
      .some((line) => line.trim() && normalized.includes(line.trim()))
  })
}

const documents = async (
  req: PayloadRequest,
  work: Reading,
  claims: ReturnType<typeof validate>['plan']['claims'],
) => {
  if (!claims.length) return []
  const keys = claims.map((c) => digest(claimIdentity(work.data.focus.id, c.kind, c.statement)))
  const existing = await txRows(
    req,
    sql`SELECT id FROM claims WHERE engine_idempotency_key IN ${keys}`,
  )
  if (existing.rows.length || new Set(keys).size !== keys.length) return unavailable()
  const texts = claims.map((c) => c.embeddingText)
  if (Buffer.byteLength(texts.join('\n')) > 2048) return unavailable()
  if (claims.some((c) => copied(work, c.statement) || copied(work, c.englishPivot)))
    return unavailable()
  return texts
}

export const prepare = async (
  req: PayloadRequest,
  lease: { focus: number; ids: number[]; revision: string },
  output: unknown,
) => {
  await shareSenderNames(req)
  await txRows(req, sql`SELECT id FROM entries WHERE id=${lease.focus} FOR UPDATE`)
  const { rows: anchors } = await txRows<{ id: number }>(
    req,
    sql`
    SELECT id FROM claims WHERE id IN (SELECT claim_id FROM mentions WHERE entry_id IN ${lease.ids})
    ORDER BY id FOR UPDATE`,
  )
  if (anchors.length)
    await txRows(
      req,
      sql`SELECT id FROM mentions WHERE claim_id IN ${anchors.map((row) => row.id)} FOR SHARE`,
    )
  const work = await packet(req, lease.focus, lease)
  if (!work || work.revision !== lease.revision) return unavailable()
  const { plan, proposal } = validate(work, output)
  const texts = await documents(req, work, plan.claims)
  return { focus: work.data.focus, ids: work.ids, plan, proposal, texts }
}

export const commit = async (
  req: PayloadRequest,
  { focus, ids, plan, proposal }: Awaited<ReturnType<typeof prepare>>,
  vectors: number[][],
  score: (scope: Scope) => Promise<unknown>,
) => {
  const { id, occurredAt, writtenAt, fingerprint } = focus
  const created = await writeExtraction(req, {
    entry: { id, default_occurred_at: occurredAt ?? writtenAt },
    plan,
    vectors,
    model,
    fingerprint,
  })
  if (created.mentions.length) {
    const claims = [...created.claims.map((c) => c.id), ...plan.references.claimIds]
    await score({ claims, mentions: created.mentions, connections: created.connections })
  }
  if (proposal) {
    const rows = await originals(req, ids)
    proposal.data.dependencies = [...rows.values()].map(snapshot)
    await suggest(req, proposal)
  }
  return fingerprint
}
