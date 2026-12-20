import { z } from 'zod'
import { offer, prepareProposal, suggest } from '../knowledge/discovery-evidence'
import { closeInvitation, invited, visibleGrant } from '../access/invitation'
import { searchInput, readInput, searchOriginals, rereadOriginal } from '../access/read'
import { unavailable } from '../access/originals'
import { archiveTool } from './tool-response'

const run = z.uuid()

const scope = archiveTool(
  {
    description:
      'Check an existing invitation. Host supplies run on bound grants. Returns mode, knowledge permissions, IDs, run, expiry (epoch ms) and calls left. Costs one call. Never creates access. No generic fallback.',
    input: z.strictObject({ run: run.optional() }),
  },
  (input, req) =>
    invited(req, input.run, (grant) => ({
      knowledge: grant.handoff?.knowledge ?? [],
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
      'Find one literal spelling in invited originals. Zero matches cannot rule out variants or translations. Costs one call. Full counts and up to 20 reread offsets starting 300 code points before each hit. Try variants and opposites independently.',
    input: searchInput.extend({ run }),
  },
  (input, req) =>
    invited(req, input.run, (grant, rows) =>
      searchOriginals(
        rows,
        input.term,
        grant.dependencies.map((item) => item.id),
      ),
    ),
  'invited',
)

const read = archiveTool(
  {
    description:
      'Check speaker and qualifications in up to 4000 Unicode code points of the invited revision. Follow nextOffset as needed. Records the window and costs one call.',
    input: readInput.extend({ run }),
  },
  ({ run: session, entryId, offset }, req) =>
    invited(req, session, (grant, rows) => {
      const result = rereadOriginal(rows, { entryId, offset })
      grant.windows.push({
        entryId,
        start: offset,
        end: offset + Array.from(result.passage).length,
      })
      return result
    }),
  'invited',
)

const close = archiveTool(
  {
    description:
      'End only the bound invitation without saving a reading. No offer accepted. Works on stale or expired runs.',
    input: z.strictObject({ run }),
    annotations: { title: 'Close invitation', readOnlyHint: false, openWorldHint: false },
  },
  (input, req) => closeInvitation(req, input.run),
  'invited',
)

const finish = archiveTool(
  {
    description:
      'Discovery researcher only. Close empty or, with explicit discover permission, persist for owner review one tentative reading grounded in opened, complete, unique owner sentences. Supply exact excerpts with Unicode [start,end) offsets. No graph or provider writes.',
    visible: visibleGrant('finish'),
    input: z.strictObject({ run, offer: offer.optional() }),
  },
  (input, req) =>
    invited(
      req,
      input.run,
      async (grant, rows) => {
        if (grant.handoff && grant.mode !== 'discover') return unavailable()
        if (!input.offer) return { status: 'closed' }
        if (grant.mode !== 'discover') return unavailable()
        await suggest(req, prepareProposal(input.offer, grant, rows))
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
  close_invitation: close,
  finish_discovery: finish,
}
