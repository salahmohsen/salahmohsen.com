import { sql } from '@payloadcms/db-postgres'
import { createPayloadRequest, type Payload } from 'payload'

import { lockSenderNames } from '../collections/entry-links'
import { inTransaction, txRows } from '../collections/mcp/db'
import type { ImportPlanInput, Warnings } from '../model/import-plan'
import { buildPeopleMatcher, type MatcherPerson } from '../model/people-matcher'
import { syncPeople, syncSources, type SubjectIds } from './archive-import-actors'
import { createAliasAudit } from './archive-import-audit'
import { entryBodyConverter } from './archive-import-body'
import { runSteps, type ImportContext } from './archive-import-context'
import { syncEntries } from './archive-import-entries'
import {
  planRetirement,
  retireEntries,
  syncChapters,
  syncLifeEvents,
} from './archive-import-timeline'

const skippedCodes = ['DIARY_EMPTY_BODY', 'DIARY_EXCLUDED', 'ENTRY_TRASHED'] as const

const syncAll = async (context: ImportContext, plan: ImportPlanInput) => {
  const ids: SubjectIds = new Map()
  const entryIds = new Map<string, number | string>()
  const peopleByRef = new Map<string, Array<number | string>>()
  const roster = new Map<number | string, MatcherPerson>()
  const warnings: Warnings = { ...plan.warnings }
  const { retirement, ...first } = await runSteps({
    retirement: () => planRetirement(context, plan),
    people: () => syncPeople(context, plan.people, { ids, warnings, roster }),
    sources: () => syncSources(context, plan.sources, ids),
  })
  const matcher = buildPeopleMatcher([...roster.values()])
  const audit = createAliasAudit(matcher)
  const rest = await runSteps({
    entries: () =>
      syncEntries(context, plan.entries, {
        convert: entryBodyConverter(context.payload),
        predecessors: retirement.stored,
        matcher,
        audit,
        ids,
        entryIds,
        peopleByRef,
        warnings,
      }),
    chapters: () => syncChapters(context, plan.chapters),
    lifeEvents: () =>
      syncLifeEvents(context, plan.lifeEvents, {
        entryIds,
        targets: retirement.targets,
        matcher,
        peopleByRef,
        audit,
      }),
    retiredEntries: () => retireEntries(context, retirement, entryIds),
  })
  const skipped = Object.fromEntries(skippedCodes.map((code) => [code, warnings[code] ?? 0]))
  const left = Object.entries(warnings).filter(
    ([code]) => !(skippedCodes as readonly string[]).includes(code),
  )
  return {
    ...first,
    ...rest,
    entries: { ...rest.entries, skipped },
    aliasMatches: audit.summary(),
    warnings: Object.fromEntries(left),
  }
}

/**
 * Reads the database, compares it with `plan` and returns what was created, updated or left alone, counts only.
 * With `apply`, writes the difference inside one transaction that holds a transaction-scoped advisory lock, so concurrent applies run one after another, and rolls back on the first error; otherwise writes nothing.
 */
export const runImport = async (payload: Payload, plan: ImportPlanInput, apply: boolean) => {
  if (!apply) return syncAll({ payload, apply, req: undefined }, plan)
  const req = await createPayloadRequest({ payload })
  return inTransaction(req, async () => {
    await txRows(req, sql`SELECT pg_advisory_xact_lock(hashtext('archive-import'))`)
    await lockSenderNames(req)
    return syncAll({ payload, apply, req }, plan)
  })
}
