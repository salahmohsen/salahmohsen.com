import type { CollectionConfig } from 'payload'

import { archiveReadOnlyForAgents, isArchiveAgent } from '@/core/server/access'

import { languages, stances, voiceTypes } from '../model/archive-options'
import { requireLiveEntries } from './entry-links'
import { archiveContext, bidi, engineField, ownerBacklink, validateCalendarDate } from './fields'

export const Mentions = {
  slug: 'mentions',
  access: {
    ...archiveReadOnlyForAgents,
    read: ({ req }) => {
      if (req.user?.collection === 'users') return true
      if (!isArchiveAgent(req)) return false
      return { entry: { exists: true }, 'entry.deletedAt': { exists: false } }
    },
  },
  labels: { singular: 'Evidence', plural: 'Evidence' },
  admin: {
    group: 'Engine',
    useAsTitle: 'verbatimExcerpt',
    defaultColumns: ['verbatimExcerpt', 'voiceType', 'stance', 'occurredAt'],
  },
  versions: false,
  fields: [
    archiveContext(),
    { name: 'verbatimExcerpt', type: 'textarea', required: true, admin: bidi },
    engineField(),
    ownerBacklink('inquiries', 'mentions'),
    {
      type: 'row',
      fields: [
        {
          name: 'entry',
          type: 'relationship',
          relationTo: 'entries',
          required: true,
          hooks: { beforeChange: [requireLiveEntries] },
        },
        { name: 'claim', type: 'relationship', relationTo: 'claims', required: true },
      ],
    },
    {
      type: 'row',
      fields: [
        {
          name: 'voiceType',
          type: 'select',
          required: true,
          options: [...voiceTypes],
        },
        { name: 'stance', type: 'select', options: [...stances] },
      ],
    },
    {
      name: 'source',
      type: 'relationship',
      relationTo: 'sources',
      admin: { condition: (data) => data.voiceType === 'source' },
    },
    {
      name: 'person',
      type: 'relationship',
      relationTo: 'people',
      admin: { condition: (data) => data.voiceType === 'external-person' },
    },
    {
      name: 'speakerLabel',
      type: 'text',
      admin: { ...bidi, condition: (data) => data.voiceType !== 'self' },
    },
    {
      name: 'language',
      type: 'select',
      options: [...languages],
      admin: { position: 'sidebar' },
    },
    {
      name: 'occurredAt',
      type: 'date',
      validate: validateCalendarDate,
      admin: { position: 'sidebar' },
    },
  ],
} satisfies CollectionConfig
