import { sql } from '@payloadcms/db-postgres'
import { z } from 'zod'

import { normalizeArabicSearch } from '../../model/arabic-search'
import { inTransaction, txRows } from '../db'
import { archiveTool } from './tool-response'
import { ArchiveToolError } from '../error'

const question = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((value) => !/[\r\n\v\f\u0085\p{Zl}\p{Zp}]/u.test(value), {
    message: 'Each question must be a single line.',
  })
  .refine((value) => /[\p{L}\p{N}]/u.test(value), { message: 'Include a question in words.' })
  .refine((value) => /^[^?؟]+[?؟]$/u.test(value), {
    message: 'Each question must end with ? or ؟.',
  })

const input = z.strictObject({
  seedId: z.number().int().positive(),
  questions: z
    .array(question)
    .min(1)
    .max(3)
    .refine((items) => new Set(items.map(normalizeArabicSearch)).size === items.length, {
      message: 'Questions must be distinct.',
    }),
})

export const proposeSeedQuestions = archiveTool(
  {
    description:
      'Only when the owner explicitly requests persistence. Writes up to three structural questions on an incubating creative seed that has none yet. Each question is one line, at most 200 characters and ends with ? or ؟; they must be distinct. Refuses seeds that are missing, trashed, not incubating or already have questions.',
    input,
    annotations: { title: 'Propose seed questions', destructiveHint: false },
  },
  async ({ seedId, questions }, req) =>
    inTransaction(req, async () => {
      const { rows } = await txRows<{ id: number }>(
        req,
        sql`SELECT id FROM creative_seeds WHERE id = ${seedId} AND deleted_at IS NULL FOR UPDATE`,
      )
      if (rows.length === 0) throw new ArchiveToolError('seed-not-found')
      const own = {
        collection: 'creative-seeds',
        id: seedId,
        overrideAccess: true,
        req,
        depth: 0,
      } as const
      const seed = await req.payload.findByID(own)
      if (seed.status !== 'incubating') {
        throw new ArchiveToolError('seed-not-incubating', { status: seed.status })
      }
      if ((seed.structuralQuestions ?? []).length > 0) {
        throw new ArchiveToolError('seed-already-has-questions')
      }
      await req.payload.update({
        ...own,
        data: { structuralQuestions: questions.map((text) => ({ question: text })) },
      })
      return { seedId, structuralQuestions: questions }
    }),
)
