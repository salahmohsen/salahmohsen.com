import type { Payload } from 'payload'

import { ImportStateError, type ImportPlanInput, type Warnings } from '../model/import-plan'
import { syncPeople, syncSources, type SubjectIds } from './archive-import-actors'
import { entryBodyConverter } from './archive-import-body'
import { runSteps, type ImportContext } from './archive-import-context'
import { syncEntries } from './archive-import-entries'
import { syncChapters, syncLifeEvents } from './archive-import-timeline'

const skippedCodes = ['DIARY_EMPTY_BODY', 'DIARY_EXCLUDED', 'ENTRY_TRASHED'] as const

const syncAll = async (context: ImportContext, plan: ImportPlanInput) => {
  const ids: SubjectIds = new Map()
  const entryIds = new Map<string, number | string>()
  const warnings: Warnings = { ...plan.warnings }
  const done = await runSteps({
    people: () => syncPeople(context, plan.people, ids, warnings),
    sources: () => syncSources(context, plan.sources, ids),
    entries: () =>
      syncEntries(context, plan.entries, {
        toBody: entryBodyConverter(context.payload),
        ids,
        entryIds,
        warnings,
      }),
    chapters: () => syncChapters(context, plan.chapters),
    lifeEvents: () => syncLifeEvents(context, plan.lifeEvents, entryIds),
  })
  const skipped = Object.fromEntries(skippedCodes.map((code) => [code, warnings[code] ?? 0]))
  const rest = Object.entries(warnings).filter(
    ([code]) => !(skippedCodes as readonly string[]).includes(code),
  )
  return { ...done, entries: { ...done.entries, skipped }, warnings: Object.fromEntries(rest) }
}

type TransactionalAdapter = Payload['db'] & {
  execute: (args: { db: unknown; raw: string }) => Promise<unknown>
  sessions: Record<string, { db: unknown } | undefined>
}

const lockImport = async (payload: Payload, transactionID: string | number) => {
  const adapter = payload.db as TransactionalAdapter
  const session = adapter.sessions[transactionID]
  if (!session) throw new ImportStateError('the import transaction is not open')
  await adapter.execute({
    db: session.db,
    raw: "SELECT pg_advisory_xact_lock(hashtext('archive-import'))",
  })
}

/**
 * Reads the database, compares it with `plan` and returns what was created, updated or left alone, counts only.
 * With `apply`, writes the difference inside one transaction that holds a transaction-scoped advisory lock, so concurrent applies run one after another, and rolls back on the first error; otherwise writes nothing.
 */
export const runImport = async (payload: Payload, plan: ImportPlanInput, apply: boolean) => {
  if (!apply) return syncAll({ payload, apply, req: undefined }, plan)
  const transactionID = await payload.db.beginTransaction()
  if (transactionID === null) throw new ImportStateError('the database adapter has no transactions')
  try {
    await lockImport(payload, transactionID)
    const summary = await syncAll({ payload, apply, req: { transactionID } }, plan)
    await payload.db.commitTransaction(transactionID)
    return summary
  } catch (error) {
    await payload.db.rollbackTransaction(transactionID)
    throw error
  }
}
