import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'
import { z } from 'zod'
import { exactPassage, quoted } from '../../model/extraction-plan'
import { fullyInScope } from './claim-candidates'
import { txRows } from './db'
import { evidence, proposal, type Proposal } from './discovery-evidence'
import { connectionIdentity, digest, engineVersion, claimIdentity, mentionIdentity } from './engine'
import { category } from '../../model/invitation'
import { invited, visibleGrant, type Invitation } from './invitation'
import { current, unavailable, type Original } from './originals'
import { permitted } from './permits'
import { archiveTool, ArchiveToolError } from './tool-response'

const opened = (grant: Invitation, row: Original) => {
  const windows = grant.windows
    .filter((w) => w.entryId === row.id)
    .sort((a, b) => a.start - b.start)
  const end = windows.reduce((until, w) => (w.start <= until ? Math.max(until, w.end) : until), 0)
  return end > 0 && end === Array.from(row.body).length
}

type Originals = Map<number, Original>

const kept = async (req: PayloadRequest, entryId: number, rows: Originals, read: Originals) => {
  const result = await txRows<{ revision: string; proposal: Proposal }>(
    req,
    sql`
    SELECT revision,proposal FROM discoveries WHERE status='kept'
    AND proposal->'references' @> ${JSON.stringify([{ entryId }])}::jsonb ORDER BY id`,
  )
  return result.rows.flatMap((item) => {
    if (!permitted(item.revision)) return []
    const parsed = proposal.safeParse(item.proposal)
    if (!parsed.success) return []
    const { dependencies, references, ...reading } = parsed.data
    if (
      !current(rows, dependencies) ||
      !references.every((r) => read.has(r.entryId) && dependencies.some((d) => d.id === r.entryId))
    )
      return []
    return [
      {
        ...reading,
        status: 'kept',
        tentative: true,
        evidence: evidence(parsed.data, read).map(({ entryId, excerpt, stance, role }) => ({
          entryId,
          excerpt,
          stance,
          role,
          voice: 'self',
        })),
      },
    ]
  })
}

type Ground = {
  entryId: number
  excerpt: string
  stance: string
  fingerprint: string
  key: string
  attributed: boolean
}
type Claim = {
  id: number
  statement: string
  kind: string
  fingerprint: string
  key: string
  grounds: Ground[]
}
type Edge = {
  key: string
  type: string
  qualification: string
  rationale: string
  status: string
  fingerprint: string
}

const grounded = (claim: Claim, read: Originals) => {
  const { statement, kind, grounds } = claim
  const anchored = grounds.some(
    (g) =>
      g.fingerprint === claim.fingerprint &&
      digest(claimIdentity(g.entryId, kind, statement)) === claim.key,
  )
  if (
    !anchored ||
    !grounds.every((g) => {
      const entry = read.get(g.entryId)
      return (
        entry &&
        g.attributed &&
        g.stance &&
        g.fingerprint === entry.fingerprint &&
        g.key === digest(mentionIdentity(g.entryId, g.fingerprint, claim.id, g.excerpt)) &&
        exactPassage(entry.body, g.excerpt) &&
        !quoted(entry.body, g.excerpt)
      )
    })
  )
    return
  return {
    kind,
    statement,
    evidence: grounds.map(({ entryId, excerpt, stance }) => ({
      entryId,
      excerpt,
      stance,
      voice: 'self',
    })),
  }
}

const scopedClaims = (read: Originals) => {
  const ids = Array.from(read.keys())
  return sql`WITH scoped AS (
    SELECT c.id,c.statement,c.kind,c.engine_input_fingerprint AS fingerprint,c.engine_idempotency_key AS key,
    jsonb_agg(jsonb_build_object('entryId',m.entry_id,'excerpt',m.verbatim_excerpt,'stance',m.stance,
      'fingerprint',m.engine_input_fingerprint,'key',m.engine_idempotency_key,
      'attributed',m.voice_type='self' AND m.source_id IS NULL AND m.person_id IS NULL
        AND m.speaker_label IS NULL AND m.engine_version=${engineVersion} AND m.updated_at=m.created_at)
      ORDER BY m.id) AS grounds
    FROM claims c JOIN mentions m ON m.claim_id=c.id
    WHERE c.engine_version=${engineVersion} AND ${fullyInScope({ entryIds: ids }, sql`c.id`)}
    GROUP BY c.id
  )`
}

export const groundedClaims = async (req: PayloadRequest, read: Originals) => {
  const result = await txRows<Claim>(
    req,
    sql`${scopedClaims(read)} SELECT * FROM scoped ORDER BY id`,
  )
  return result.rows.flatMap((c) => {
    const claim = grounded(c, read)
    return claim ? [{ id: c.id, ...claim }] : []
  })
}

const graph = async (
  req: PayloadRequest,
  entryId: number,
  read: Originals,
  connections: boolean,
) => {
  const claims = scopedClaims(read)
  const focus = JSON.stringify([{ entryId }])
  if (!connections) {
    const result = await txRows<Claim>(
      req,
      sql`${claims} SELECT * FROM scoped WHERE grounds @> ${focus}::jsonb ORDER BY id`,
    )
    return result.rows.flatMap((c) => grounded(c, read) ?? [])
  }
  const result = await txRows<{ a: Claim; b: Claim } & Edge>(
    req,
    sql`${claims}
    SELECT to_jsonb(a) AS a,to_jsonb(b) AS b,e.engine_idempotency_key AS key,e.type,e.qualification,e.rationale,e.status,e.engine_input_fingerprint AS fingerprint
    FROM connections e JOIN scoped a ON a.id=e.source_claim_id JOIN scoped b ON b.id=e.target_claim_id
    WHERE e.status IN ('proposed','confirmed') AND e.engine_version=${engineVersion} AND e.created_at=e.updated_at
    AND btrim(e.qualification)<>'' AND btrim(e.rationale)<>''
    AND (a.grounds @> ${focus}::jsonb OR b.grounds @> ${focus}::jsonb) ORDER BY e.id`,
  )
  return result.rows.flatMap(
    ({ a, b, key, fingerprint, type, status, qualification, rationale }) => {
      const source = grounded(a, read)
      const target = grounded(b, read)
      if (
        key !== digest(connectionIdentity(type, a.id, b.id)) ||
        !source ||
        !target ||
        ![...a.grounds, ...b.grounds].some((g) => g.fingerprint === fingerprint)
      )
        return []
      return [{ source, target, type, status, qualification, rationale }]
    },
  )
}

const sources = async (req: PayloadRequest, entry: Original) => {
  const result = await txRows<{ title: string; type: string }>(
    req,
    sql`
    SELECT DISTINCT s.title,s.type FROM entries_rels r JOIN sources s ON s.id=r.sources_id
    WHERE r.parent_id=${entry.id} AND r.path='subjects' AND s.needs_review IS FALSE
    AND btrim(s.title)<>'' AND strpos(${entry.body},s.title)>0 ORDER BY s.title`,
  )
  return result.rows.map((source) => ({ ...source, voice: 'source', endorsement: 'unknown' }))
}

export const invitedKnowledge = archiveTool(
  {
    description:
      'Only on explicit Engine permission. After reading each relevant original fully, inspect one category anchored to an invited entry. Connections include both claims and qualifications. Kept readings remain tentative. Empty means no eligible context. Debits one call. No saves or provider calls.',
    visible: visibleGrant('knowledge'),
    input: z.strictObject({ run: z.uuid(), entryId: z.int().positive(), category }),
    annotations: { title: 'Check invited evidence', openWorldHint: false, readOnlyHint: false },
  },
  (input, req) =>
    invited(req, input.run, async (grant, rows) => {
      if (!grant.handoff?.knowledge.includes(input.category) || !rows.has(input.entryId))
        return unavailable()
      const read = new Map([...rows].filter(([, row]) => opened(grant, row)))
      const entry = read.get(input.entryId)
      if (!entry) throw new ArchiveToolError('read_original_first')
      const items = await (input.category === 'discoveries'
        ? kept(req, entry.id, rows, read)
        : input.category === 'sources'
          ? sources(req, entry)
          : graph(req, entry.id, read, input.category === 'connections'))
      return {
        category: input.category,
        interpretation: 'Derived context only. Verify attribution and stance against originals.',
        items,
      }
    }),
  'invited',
)
