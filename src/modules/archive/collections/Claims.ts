import type { CollectionConfig } from 'payload'

import { archiveReadOnlyForAgents } from '@/core/server/access'

import { normalizeArabicSearch } from '../model/arabic-search'
import { claimKinds, languages } from '../model/archive-options'
import { archiveContext, bidi, engineField, ownerBacklink } from './fields'

export const Claims = {
  slug: 'claims',
  access: archiveReadOnlyForAgents,
  admin: {
    group: 'Engine',
    useAsTitle: 'statement',
    defaultColumns: ['statement', 'kind', 'language', 'updatedAt'],
  },
  hooks: {
    beforeChange: [
      ({ data, originalDoc }) => {
        const statement = (data.statement ?? originalDoc?.statement) as string | undefined
        const pivot: unknown = data.searchIndex?.englishPivot
        if (statement === undefined && typeof pivot !== 'string') return data
        return {
          ...data,
          searchIndex: {
            ...data.searchIndex,
            ...(statement !== undefined && { normalizedArabic: normalizeArabicSearch(statement) }),
            ...(typeof pivot === 'string' && { englishPivot: pivot.normalize('NFKC') }),
          },
        }
      },
    ],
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
    archiveContext(),
    {
      type: 'row',
      fields: [
        {
          name: 'kind',
          type: 'select',
          required: true,
          options: [...claimKinds],
        },
        { name: 'language', type: 'select', required: true, options: [...languages] },
      ],
    },
    { name: 'statement', type: 'textarea', required: true, admin: bidi },
    engineField(),
    {
      type: 'collapsible',
      label: 'Search Index',
      admin: { initCollapsed: true },
      fields: [
        {
          name: 'searchIndex',
          type: 'group',
          fields: [
            { name: 'englishPivot', type: 'text' },
            { name: 'normalizedArabic', type: 'text', admin: { ...bidi, readOnly: true } },
            { name: 'embeddingModel', type: 'text' },
          ],
        },
      ],
    },
    {
      type: 'collapsible',
      label: 'Backlinks',
      fields: [
        ownerBacklink('inquiries', 'claims'),
        {
          name: 'mentions',
          label: 'Evidence',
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
