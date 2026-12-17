import type { CollectionConfig } from 'payload'

import { adminOnlyField, archiveCreateForAgents } from '@/core/server/access'

import { languages, sourceTypes } from '../model/archive-options'
import { lockEntryLinks, unlinkFromEntries } from './entry-links'
import { aliasesField, bidi } from './fields'

export const Sources = {
  slug: 'sources',
  access: archiveCreateForAgents,
  admin: {
    group: 'Brain',
    useAsTitle: 'title',
    defaultColumns: ['title', 'type', 'creator', 'status', 'needsReview'],
  },
  llmInstructions:
    'Books, films, series, poems, essays, podcasts and other sources the archive refers to. Agents can find, count and create sources; check for an existing title or alias before creating one.',
  hooks: {
    afterDelete: [unlinkFromEntries('sources')],
    beforeOperation: [lockEntryLinks],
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
          name: 'type',
          type: 'select',
          required: true,
          options: [...sourceTypes],
          admin: { width: '35%' },
        },
      ],
    },
    {
      type: 'row',
      fields: [
        { name: 'creator', type: 'text', admin: bidi },
        { name: 'language', type: 'select', options: [...languages] },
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
          label: 'Evidence',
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
      name: 'status',
      type: 'select',
      options: ['want', 'in-progress', 'finished', 'abandoned'],
      admin: { position: 'sidebar' },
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
