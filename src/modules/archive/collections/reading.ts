import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest, Endpoint } from 'payload'
import { imagesFor, uploadIds } from './entry-images'
import { readingPath, readRequest, type Original, type Comparison } from '../model/reading'
import { ownerRequest, reply } from './owner-request'
import { fullyInScope, inScope } from './knowledge/claim-candidates'
import { readRows, isoUtc } from './db'

const eligible = (id: number) => sql`WITH live AS (
 SELECT m.id,m.claim_id,m.entry_id AS entry,m.verbatim_excerpt AS quote,
 m.voice_type AS voice,m.stance,coalesce(m.speaker_label,p.name,s.title) AS speaker,
 e.title,e.date_precision AS precision,e.processing_content_fingerprint AS fingerprint,
 ${isoUtc(sql`coalesce(m.occurred_at,e.occurred_at,e.written_at)`)} AS date,
 substring(e.body_text FROM greatest(1,pos-180) FOR least(pos-1,180)+length(m.verbatim_excerpt)+180) AS context
 FROM mentions m JOIN entries e ON e.id=m.entry_id
 LEFT JOIN people p ON p.id=m.person_id LEFT JOIN sources s ON s.id=m.source_id
 CROSS JOIN LATERAL (SELECT strpos(e.body_text,m.verbatim_excerpt) AS pos) location
 WHERE ${inScope({})} AND e.kind<>'correspondence' AND pos>0
 AND length(trim(m.verbatim_excerpt)) BETWEEN 1 AND 2000
 ), pairs AS (
 SELECT DISTINCT ON (c.id) c.id,c.status,c.type AS kind,c.rationale,c.qualification,
 to_jsonb(a)-'fingerprint'-'claim_id' AS "left",to_jsonb(b)-'fingerprint'-'claim_id' AS "right"
 FROM connections c JOIN live a ON a.claim_id=c.source_claim_id JOIN live b ON b.claim_id=c.target_claim_id
 WHERE c.status IN ('confirmed','proposed') AND ${id} IN (a.entry,b.entry) AND a.entry<>b.entry
 AND (c.engine_input_fingerprint IS NULL OR c.engine_input_fingerprint IN (a.fingerprint,b.fingerprint))
 AND ${fullyInScope({}, sql`c.source_claim_id,c.target_claim_id`)}
 ORDER BY c.id,a.id,b.id)`

const read = async (
  req: PayloadRequest,
  { entry, compare }: ReturnType<typeof readRequest.parse>,
) => {
  if (compare)
    return readRows<Comparison>(
      req,
      sql`${eligible(entry)} SELECT *,count(*) over()::int AS total FROM pairs ORDER BY id LIMIT 12`,
    )
  const item = await req.payload.findByID({
    collection: 'entries',
    id: entry,
    req,
    overrideAccess: false,
    depth: 0,
    joins: false,
    select: { bodyText: true, body: true, kind: true, deletedAt: true },
  })
  if (item.deletedAt) throw new Error('Unavailable')
  const [images, links] = await Promise.all([
    imagesFor(req, item.kind === 'correspondence' ? [] : uploadIds(item.body)),
    readRows(req, sql`${eligible(entry)} SELECT id FROM pairs LIMIT 1`),
  ])
  return { text: item.bodyText ?? '', images, linked: Boolean(links.length) } satisfies Original
}
export const readingEndpoint: Endpoint = {
  path: readingPath,
  method: 'post',
  handler: ownerRequest('reading', readRequest, read, () => reply({ error: 'Unavailable' }, 404)),
}
