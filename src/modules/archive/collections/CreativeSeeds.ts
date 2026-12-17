import type { CollectionConfig } from 'payload'

import { archiveTrashHiddenFromAgents } from '@/core/server/access'

import { bidi } from './fields'

export const CreativeSeeds = {
  slug: 'creative-seeds',
  access: archiveTrashHiddenFromAgents,
  admin: {
    group: 'Archive',
    useAsTitle: 'workingQuestion',
    defaultColumns: ['workingQuestion', 'seedType', 'status', 'medium', 'score'],
  },
  enableQueryPresets: true,
  trash: true,
  versions: { maxPerDoc: 50 },
  fields: [
    {
      type: 'tabs',
      tabs: [
        {
          label: 'Studio',
          fields: [
            { name: 'workingQuestion', type: 'textarea', required: true, admin: bidi },
            {
              name: 'structuralQuestions',
              type: 'array',
              maxRows: 3,
              fields: [{ name: 'question', type: 'text', required: true, admin: bidi }],
            },
            { name: 'riffs', type: 'relationship', relationTo: 'entries', hasMany: true },
          ],
        },
        {
          label: 'Graph Evidence',
          fields: [
            { name: 'works', type: 'relationship', relationTo: 'works', hasMany: true },
            { name: 'claims', type: 'relationship', relationTo: 'claims', hasMany: true },
            {
              type: 'collapsible',
              label: 'Mentions & Connections',
              admin: { initCollapsed: true },
              fields: [
                { name: 'mentions', type: 'relationship', relationTo: 'mentions', hasMany: true },
                {
                  name: 'connections',
                  type: 'relationship',
                  relationTo: 'connections',
                  hasMany: true,
                },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'status',
      type: 'select',
      options: ['incubating', 'ready', 'in-progress', 'published', 'compost'],
      defaultValue: 'incubating',
      admin: { position: 'sidebar' },
    },
    {
      name: 'seedType',
      type: 'select',
      required: true,
      options: ['convergence', 'tension', 'arc', 'stale-spark'],
      admin: { position: 'sidebar' },
    },
    {
      name: 'medium',
      type: 'select',
      options: ['undecided', 'essay', 'photography', 'film', 'project'],
      defaultValue: 'undecided',
      admin: { position: 'sidebar' },
    },
    { name: 'score', type: 'number', admin: { position: 'sidebar', readOnly: true } },
    { name: 'lastActivityAt', type: 'date', admin: { position: 'sidebar', readOnly: true } },
  ],
} satisfies CollectionConfig
