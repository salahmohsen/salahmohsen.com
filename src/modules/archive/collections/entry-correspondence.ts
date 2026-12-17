import type { Field } from 'payload'

import { isAdminUserField } from '@/core/server/access'

import { correspondenceChannels, messageDirections } from '../model/archive-options'
import { bidi, requiredTrimmed } from './fields'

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
