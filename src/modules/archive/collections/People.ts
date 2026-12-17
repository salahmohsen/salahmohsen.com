import type { CollectionConfig } from 'payload'

import { adminOnlyField, archiveCreateForAgents } from '@/core/server/access'

import {
  keepMessageSenders,
  lockSenderNames,
  refreshSenderText,
  unlinkFromEntries,
} from './entry-links'
import { aliasesField, bidi } from './fields'

export const People = {
  slug: 'people',
  access: archiveCreateForAgents,
  admin: {
    group: 'Brain',
    useAsTitle: 'name',
    defaultColumns: ['name', 'roleLabel', 'reviewStatus', 'isRolePlaceholder'],
  },
  llmInstructions:
    'People and role placeholders named in the archive. Agents can find, count and create people; check names and aliases first and set isRolePlaceholder when only a role is known.',
  hooks: {
    afterChange: [refreshSenderText],
    afterDelete: [unlinkFromEntries('people')],
    beforeDelete: [keepMessageSenders],
    beforeOperation: [
      async ({ operation, req }) => {
        if (operation === 'update') await lockSenderNames(req)
      },
    ],
  },
  versions: false,
  fields: [
    {
      type: 'row',
      fields: [
        { name: 'name', type: 'text', required: true, admin: { ...bidi, width: '60%' } },
        { name: 'roleLabel', type: 'text', admin: { ...bidi, width: '40%' } },
      ],
    },
    {
      type: 'collapsible',
      label: 'Aliases & Merge',
      admin: { initCollapsed: true },
      fields: [
        aliasesField(),
        { name: 'mergedInto', type: 'relationship', relationTo: 'people', access: adminOnlyField },
      ],
    },
    { name: 'notes', type: 'textarea', admin: bidi },
    {
      type: 'collapsible',
      label: 'Backlinks',
      fields: [
        {
          name: 'lifeEvents',
          type: 'join',
          collection: 'life-events',
          on: 'people',
          admin: { allowCreate: false, defaultColumns: ['title', 'occurredAt', 'status'] },
        },
        {
          name: 'mentions',
          label: 'Evidence',
          type: 'join',
          collection: 'mentions',
          on: 'person',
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
      name: 'reviewStatus',
      type: 'select',
      options: ['proposed', 'verified', 'merged'],
      defaultValue: 'proposed',
      access: adminOnlyField,
      admin: { position: 'sidebar' },
    },
    {
      name: 'isRolePlaceholder',
      type: 'checkbox',
      defaultValue: false,
      admin: { position: 'sidebar' },
    },
  ],
} satisfies CollectionConfig
