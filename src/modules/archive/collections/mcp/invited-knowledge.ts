import { z } from 'zod'
import { graph, kept, sources } from '../knowledge/grounded'
import { category } from '../../model/invitation'
import { invited, visibleGrant, type Invitation } from '../access/invitation'
import { unavailable, type Original } from '../access/originals'
import { archiveTool } from './tool-response'
import { ArchiveToolError } from '../error'

const opened = (grant: Invitation, row: Original) => {
  const windows = grant.windows
    .filter((w) => w.entryId === row.id)
    .sort((a, b) => a.start - b.start)
  const end = windows.reduce((until, w) => (w.start <= until ? Math.max(until, w.end) : until), 0)
  return end > 0 && end === Array.from(row.body).length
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
