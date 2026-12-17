import type { CollectionConfig } from 'payload'

import { adminOnlyField, archiveCreateForAgents } from '@/core/server/access'

import { aliasesField, bidi } from './fields'

export const Sources = {
  slug: 'sources',
  access: archiveCreateForAgents,
  admin: {
    group: 'Archive',
    useAsTitle: 'title',
    defaultColumns: ['title', 'kind', 'creator', 'year', 'needsReview'],
  },
  llmInstructions:
    'Books, films, series, poems, essays, podcasts and other sources the archive refers to. Agents can find, count and create sources; check for an existing title or alias before creating one.',
  hooks: {
    beforeChange: [
      ({ data, operation, req }) =>
        operation === 'create' && req.user?.collection === 'agents'
          ? { ...data, needsReview: true }
          : data,
    ],
  },
  versions: false,
  fields: [
    {
      type: 'row',
      fields: [
        { name: 'title', type: 'text', required: true, admin: { ...bidi, width: '65%' } },
        {
          name: 'kind',
          type: 'select',
          required: true,
          options: ['book', 'film', 'series', 'poem', 'essay', 'podcast', 'other'],
          admin: { width: '35%' },
        },
      ],
    },
    {
      type: 'row',
      fields: [
        { name: 'creator', type: 'text', admin: bidi },
        { name: 'year', type: 'number' },
      ],
    },
    { name: 'url', type: 'text' },
    {
      type: 'collapsible',
      label: 'Aliases',
      admin: { initCollapsed: true },
      fields: [aliasesField()],
    },
    {
      type: 'collapsible',
      label: 'Backlinks',
      fields: [
        {
          name: 'mentions',
          type: 'join',
          collection: 'mentions',
          on: 'source',
          admin: {
            allowCreate: false,
            defaultColumns: ['verbatimExcerpt', 'stance', 'occurredAt'],
          },
        },
        {
          name: 'entries',
          type: 'join',
          collection: 'entries',
          on: 'subjects',
          admin: { allowCreate: false, defaultColumns: ['title', 'kind', 'occurredAt'] },
        },
      ],
    },
    {
      name: 'needsReview',
      type: 'checkbox',
      defaultValue: false,
      access: adminOnlyField,
      admin: { position: 'sidebar' },
    },
  ],
} satisfies CollectionConfig
