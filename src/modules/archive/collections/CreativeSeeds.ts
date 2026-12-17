import type { CollectionConfig } from 'payload'

import { archiveTrashHiddenFromAgents } from '@/core/server/access'

import { seedStatuses, seedTypes } from '../model/archive-options'
import { requireLiveEntries } from './entry-links'
import { bidi } from './fields'

export const CreativeSeeds = {
  slug: 'creative-seeds',
  access: archiveTrashHiddenFromAgents,
  admin: {
    group: 'Brain',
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
            {
              name: 'riffs',
              type: 'relationship',
              relationTo: 'entries',
              hasMany: true,
              hooks: { beforeChange: [requireLiveEntries] },
            },
          ],
        },
        {
          label: 'Graph Evidence',
          fields: [
            { name: 'sources', type: 'relationship', relationTo: 'sources', hasMany: true },
            { name: 'claims', type: 'relationship', relationTo: 'claims', hasMany: true },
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
    {
      name: 'status',
      type: 'select',
      options: [...seedStatuses],
      defaultValue: 'incubating',
      admin: { position: 'sidebar' },
    },
    {
      name: 'seedType',
      type: 'select',
      required: true,
      options: [...seedTypes],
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
