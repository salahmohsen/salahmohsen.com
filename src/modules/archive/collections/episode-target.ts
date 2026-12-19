import { sql } from '@payloadcms/db-postgres'
import { ValidationError, type CollectionBeforeChangeHook } from 'payload'

import type { Encounter, Source } from '@/payload-types'

import { positiveRelationId } from '../model/entry-links'
import { txRows } from './mcp/db'

const episodic = (type: Source['type'] | undefined) => type === 'series' || type === 'podcast'

export const requireEpisodicSource: CollectionBeforeChangeHook<Encounter> = async ({
  data,
  originalDoc,
  req,
}) => {
  const encounter = { ...originalDoc, ...data }
  if (encounter.seasonNumber == null) return data
  const id = positiveRelationId(encounter.source)
  const { rows } = await txRows<Pick<Source, 'type'>>(
    req,
    sql`SELECT type FROM sources WHERE id = ${id} FOR SHARE`,
  )
  if (!episodic(rows[0]?.type)) {
    throw new ValidationError({
      collection: 'encounters',
      errors: [{ path: 'source', message: 'Choose a series or podcast for a season or episode.' }],
      req,
    })
  }
  return data
}

export const keepEpisodeTargets: CollectionBeforeChangeHook<Source> = async ({
  data,
  originalDoc,
  req,
}) => {
  if (!data.type || episodic(data.type) || !episodic(originalDoc?.type)) return data
  await txRows(req, sql`SELECT id FROM sources WHERE id = ${originalDoc.id} FOR UPDATE`)
  const { rows } = await txRows(
    req,
    sql`SELECT id FROM encounters WHERE source_id = ${originalDoc.id} AND season_number IS NOT NULL LIMIT 1`,
  )
  if (rows.length) {
    throw new ValidationError({
      collection: 'sources',
      errors: [{ path: 'type', message: 'This work has encounters for a season or episode.' }],
      req,
    })
  }
  return data
}
