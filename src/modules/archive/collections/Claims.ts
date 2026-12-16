import type { CollectionConfig } from 'payload'

import { archiveReadOnlyForAgents } from '@/core/server/access'

import { aliasesField, bidi, languages } from './fields'

export const Claims = {
  slug: 'claims',
  access: archiveReadOnlyForAgents,
  admin: {
    group: 'Archive',
    useAsTitle: 'statement',
    defaultColumns: ['statement', 'kind', 'language', 'updatedAt'],
  },
  hooks: {
    beforeDelete: [
      async ({ id, req }) => {
        const cleanup = { overrideAccess: true, req } as const
        await req.payload.delete({
          collection: 'mentions',
          where: { claim: { equals: id } },
          ...cleanup,
        })
        await req.payload.delete({
          collection: 'connections',
          where: { or: [{ sourceClaim: { equals: id } }, { targetClaim: { equals: id } }] },
          ...cleanup,
        })
      },
    ],
  },
  versions: false,
  fields: [
    {
      type: 'row',
      fields: [
        {
          name: 'kind',
          type: 'select',
          required: true,
          options: ['claim', 'observation', 'question'],
        },
        { name: 'language', type: 'select', required: true, options: languages },
      ],
    },
    { name: 'statement', type: 'textarea', required: true, admin: bidi },
    {
      type: 'collapsible',
      label: 'Aliases & Search Index',
      admin: { initCollapsed: true },
      fields: [
        aliasesField(),
        {
          name: 'searchIndex',
          type: 'group',
          fields: [
            { name: 'englishPivot', type: 'text' },
            { name: 'normalizedArabic', type: 'text', admin: bidi },
            { name: 'embeddingModel', type: 'text' },
          ],
        },
      ],
    },
    {
      type: 'collapsible',
      label: 'Backlinks',
      fields: [
        {
          name: 'mentions',
          type: 'join',
          collection: 'mentions',
          on: 'claim',
          admin: {
            allowCreate: false,
            defaultColumns: ['verbatimExcerpt', 'voiceType', 'occurredAt'],
          },
        },
        {
          name: 'outgoingConnections',
          type: 'join',
          collection: 'connections',
          on: 'sourceClaim',
          admin: { allowCreate: false, defaultColumns: ['type', 'targetClaim', 'status'] },
        },
        {
          name: 'incomingConnections',
          type: 'join',
          collection: 'connections',
          on: 'targetClaim',
          admin: { allowCreate: false, defaultColumns: ['sourceClaim', 'type', 'status'] },
        },
      ],
    },
  ],
} satisfies CollectionConfig
