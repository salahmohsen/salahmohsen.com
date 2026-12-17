import type { Entry } from '@/payload-types'

import { ImportStateError } from '../model/import-plan'
import { findAll, type ImportContext } from './archive-import-context'

const checkOwner = (row: Entry, threads: Map<string, string>, destinations: Set<string>) => {
  const ref = row.processing?.importRef
  const ids = (row.correspondence?.messages ?? []).map(({ externalId }) => externalId ?? '')
  if (ids.some((id) => threads.has(id) && threads.get(id) !== ref)) {
    throw new ImportStateError('message already belongs to another live thread')
  }
  if (!ref || !destinations.has(ref)) return
  if (new Set(ids).size !== ids.length || ids.some((id) => !threads.has(id))) {
    throw new ImportStateError('bundle omits stored messages or cannot identify them uniquely')
  }
}

/** Check the full stored arrays before a timeline import can replace any thread. */
export const checkStoredMessages = async (
  context: ImportContext,
  threads: Map<string, string>,
  predecessors: Entry[],
) => {
  const destinations = new Set(threads.values())
  if (!threads.size) return destinations
  const missing = predecessors.filter(
    (row) => row.kind === 'correspondence' && !row.correspondence?.threadRef,
  )
  if (missing.length) {
    throw new ImportStateError(
      `${missing.length} legacy entries missing threadRef. Verify each Gmail thread and assign it in Admin before preview. See README.md#legacy-thread-recovery`,
    )
  }
  const owners = await findAll(context, 'entries', {
    or: [
      { 'processing.importRef': { in: [...destinations] } },
      { 'correspondence.messages.externalId': { in: [...threads.keys()] } },
    ],
  })
  const retiring = new Set(predecessors.map(({ id }) => id))
  for (const row of owners) {
    if (!row.deletedAt && !retiring.has(row.id)) checkOwner(row, threads, destinations)
  }
  return destinations
}
