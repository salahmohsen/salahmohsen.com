import { sql } from '@payloadcms/db-postgres'
import { APIError, type CollectionBeforeChangeHook, type Field } from 'payload'

import { isAdminUserField } from '@/core/server/access'
import type { Entry } from '@/payload-types'

import { correspondenceChannels, messageDirections } from '../model/archive-options'
import { bidi, requiredTrimmed } from './fields'
import { txRows } from './mcp/db'

const messageIds = (entry: Partial<Entry>) =>
  (entry.correspondence?.messages ?? [])
    .map(({ externalId }) => externalId)
    .filter((value): value is string => typeof value === 'string' && value !== '')

/** A restore may not bring a transferred message back alongside its current owner. */
export const guardMessageRestore: CollectionBeforeChangeHook<Entry> = async ({
  req,
  originalDoc,
  data,
}) => {
  if (!originalDoc?.deletedAt || !('deletedAt' in data) || data.deletedAt) return
  const ids = [...new Set([...messageIds(originalDoc), ...messageIds(data)])]
  if (!ids.length) return
  const { rows } = await txRows(
    req,
    sql`
    SELECT 1 FROM entries_correspondence_messages m JOIN entries e ON e.id = m._parent_id
    WHERE e.deleted_at IS NULL AND e.id <> ${originalDoc.id} AND m.external_id IN ${ids} LIMIT 1`,
  )
  // WARNING: Payload processes a bulk restore in parallel on one transaction.
  const restoring = req.context.restoringMessages as Set<string>
  if (rows.length || ids.some((value) => restoring.has(value))) {
    throw new APIError('Another live thread already owns a message in this entry.', 409)
  }
  for (const value of ids) restoring.add(value)
}

export const isCorrespondence = (data: { kind?: unknown } | undefined) =>
  data?.kind === 'correspondence'

export const correspondenceField = {
  name: 'correspondence',
  type: 'group',
  admin: { condition: (data) => isCorrespondence(data) },
  fields: [
    {
      type: 'row',
      fields: [
        {
          name: 'channel',
          type: 'select',
          options: [...correspondenceChannels],
          defaultValue: 'email',
          admin: { width: '30%' },
        },
        { name: 'threadRef', type: 'text', admin: { width: '70%' } },
      ],
    },
    {
      name: 'messages',
      type: 'array',
      required: true,
      minRows: 1,
      access: { read: isAdminUserField },
      labels: { singular: 'Message', plural: 'Messages' },
      admin: {
        initCollapsed: true,
        components: {
          RowLabel: '/modules/archive/ui/message-row-label#MessageRowLabel',
        },
      },
      fields: [
        {
          type: 'row',
          fields: [
            {
              name: 'direction',
              type: 'select',
              required: true,
              options: [...messageDirections],
              admin: { width: '30%' },
            },
            {
              name: 'sentAt',
              type: 'date',
              admin: { width: '70%', date: { pickerAppearance: 'dayAndTime' } },
            },
          ],
        },
        {
          name: 'from',
          type: 'relationship',
          relationTo: 'people',
          hasMany: false,
          required: true,
          admin: {
            condition: (_data, siblingData) => siblingData.direction === 'inbound',
          },
        },
        {
          name: 'body',
          type: 'textarea',
          required: true,
          validate: requiredTrimmed,
          admin: { ...bidi, rows: 8 },
        },
        { name: 'externalId', type: 'text', admin: { readOnly: true } },
      ],
    },
  ],
} satisfies Field
