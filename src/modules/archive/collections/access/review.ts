import { sql } from '@payloadcms/db-postgres'
import type { Endpoint, PayloadRequest } from 'payload'
import {
  discoveryInput,
  discoveryPath,
  type Discovery,
  type DiscoveryInput,
} from '../../model/discovery'
import { ownerRequest, reply } from '../owner-request'
import { isoUtc, txRows } from '../db'
import { evidence, proposal, type Proposal } from '../knowledge/discovery-evidence'
import { closeInvitations } from './invitation'
import { current, originals, serialized, unavailable, type Original } from './originals'
import { permit, permitted, revoke } from './permits'

type Summary = Pick<Discovery, 'id' | 'revision' | 'status' | 'createdAt'>
type RecordRow = Summary & { proposal: Proposal }

const present = (row: RecordRow, rows: Map<number, Original>) => {
  const { proposal: item, ...summary } = row
  if (!permitted(row.revision) || !current(rows, item.dependencies)) {
    return {
      ...summary,
      stale: true,
      tentative: true,
      chronology: 'contrast',
      evidence: [],
      title: '',
      model: '',
      reading: '',
      alternative: '',
      whyNow: '',
      question: '',
      objection: '',
      gap: '',
      overturn: '',
    } satisfies Discovery
  }
  const { references: _references, dependencies: _dependencies, ...reading } = proposal.parse(item)
  return {
    ...summary,
    ...reading,
    stale: false,
    tentative: true,
    evidence: evidence(item, rows),
  } satisfies Discovery
}

const load = async (req: PayloadRequest, id?: number) => {
  const { rows } = await txRows<RecordRow>(
    req,
    sql`SELECT id,revision,status,proposal,
    ${isoUtc(sql`created_at`)} AS "createdAt" FROM discoveries
    WHERE ${id === undefined ? sql`TRUE` : sql`id=${id}`} ORDER BY id DESC FOR UPDATE`,
  )
  const ids = [...new Set(rows.flatMap((row) => row.proposal.dependencies.map((d) => d.id)))]
  const sources = ids.length ? await originals(req, ids) : new Map<number, Original>()
  return rows.map((row) => present(row, sources))
}

const transition = (item: Discovery, action: 'keep' | 'dismiss' | 'restore') => {
  if (item.stale) return unavailable()
  if (item.status === 'dismissed') return action === 'restore' ? 'suggested' : unavailable()
  if (action === 'dismiss') return 'dismissed'
  if (action === 'keep' && item.status === 'suggested') return 'kept'
  return unavailable()
}

const review = (req: PayloadRequest, input: DiscoveryInput) =>
  serialized(req, async () => {
    if (input.action === 'list') return { items: await load(req) }
    if (input.action === 'context') {
      const items = (await load(req)).filter(
        (item) =>
          item.status === 'kept' &&
          !item.stale &&
          item.evidence.some((ground) => ground.entryId === input.entryId),
      )
      return { items }
    }
    const [item] = await load(req, input.id)
    if (!item || item.revision !== input.revision) return unavailable()
    if (input.action === 'delete') {
      await closeInvitations(req)
      await revoke(item.revision)
      await txRows(req, sql`DELETE FROM discoveries WHERE id=${item.id}`)
    } else {
      const status = transition(item, input.action)
      await revoke(item.revision)
      const revision = await permit()
      await txRows(
        req,
        sql`UPDATE discoveries SET status=${status},revision=${revision},updated_at=now() WHERE id=${item.id}`,
      )
    }
    return { ok: true }
  })

export const discoveryEndpoint: Endpoint = {
  path: discoveryPath,
  method: 'post',
  handler: ownerRequest('discoveries', discoveryInput, review, () =>
    reply({ error: 'Unavailable' }, 409),
  ),
}
