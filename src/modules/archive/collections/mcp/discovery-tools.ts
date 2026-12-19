import { sql } from '@payloadcms/db-postgres'
import { z } from 'zod'
import { txRows } from './db'
import { offer, prepareProposal } from './discovery-evidence'
import { invited } from './invitation'
import { literalMatches, unavailable } from './originals'
import { permit } from './permits'
import { archiveTool } from './tool-response'

const run = z.uuid()

const scope = archiveTool(
  {
    description:
      'Show the current owner invitation, expires in epoch milliseconds and remaining calls. No generic tools are permitted for this key.',
    input: z.strictObject({}),
  },
  (_, req) =>
    invited(req, undefined, (grant) => ({
      run: grant.run,
      mode: grant.mode,
      expires: grant.expires,
      remaining: grant.remaining,
      entryIds: grant.dependencies.map((d) => d.id),
    })),
  'invited',
)

const search = archiveTool(
  {
    description:
      'Literal original-body search in invitation order. Full counts and up to 20 reread offsets starting 300 code points before each hit. Try variants and opposites independently.',
    input: z.strictObject({ run, term: z.string().trim().min(1).max(200) }),
  },
  (input, req) =>
    invited(req, input.run, (grant, rows) => ({
      matches: grant.dependencies.flatMap(({ id }) => {
        const original = rows.get(id) ?? unavailable()
        const result = literalMatches(original.body, input.term)
        return result.count ? [{ entryId: id, ...result }] : []
      }),
    })),
  'invited',
)

const read = archiveTool(
  {
    description:
      'Open 4000 Unicode code points from offset on the invited original revision. Follow nextOffset until null.',
    input: z.strictObject({
      run,
      entryId: z.int().positive(),
      offset: z.int().nonnegative().default(0),
    }),
  },
  ({ run: session, entryId, offset }, req) =>
    invited(req, session, (grant, rows) => {
      const original = rows.get(entryId) ?? unavailable()
      const { body, kind, language, occurredAt, writtenAt, datePrecision, fingerprint } = original
      const points = Array.from(body)
      if (offset > points.length) return unavailable()
      const end = Math.min(offset + 4000, points.length)
      grant.windows.push({ entryId, start: offset, end })
      return {
        entryId,
        kind,
        language,
        occurredAt,
        writtenAt,
        datePrecision,
        expectedContentFingerprint: fingerprint,
        offset,
        passage: points.slice(offset, end).join(''),
        nextOffset: end < points.length ? end : null,
      }
    }),
  'invited',
)

const finish = archiveTool(
  {
    description:
      'Close this invitation. Omit offer to finish empty. Discover mode accepts one tentative reading grounded in opened, complete, unique owner sentences. Supply exact excerpts with Unicode [start,end) offsets. No graph or provider writes.',
    input: z.strictObject({ run, offer: offer.optional() }),
  },
  (input, req) =>
    invited(
      req,
      input.run,
      async (grant, rows) => {
        if (!input.offer) return { status: 'closed' }
        if (grant.mode !== 'discover') return unavailable()
        const { data, identity } = prepareProposal(input.offer, grant, rows)
        const existing = await txRows(
          req,
          sql`SELECT id FROM discoveries WHERE identity=${identity}`,
        )
        if (!existing.rows.length) {
          const revision = await permit()
          await txRows(
            req,
            sql`INSERT INTO discoveries (revision,identity,status,proposal)
                VALUES (${revision},${identity},'suggested',${JSON.stringify(data)}::jsonb)`,
          )
        }
        return { status: 'closed' }
      },
      true,
    ),
  'invited',
)

export const discoveryTools = {
  invited_scope: scope,
  search_originals: search,
  reread_original: read,
  finish_discovery: finish,
}
