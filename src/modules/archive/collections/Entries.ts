import type { CollectionConfig } from 'payload'

import { archiveTrashHiddenFromAgents } from '@/core/server/access'
import { ENTRY_BODY_CLASS } from '@/shared/config/adminClasses'

import { contentFingerprint } from '../model/content-fingerprint'
import { bidi, datePrecisionField, languages, validateCalendarDate } from './fields'

export const Entries = {
  slug: 'entries',
  access: archiveTrashHiddenFromAgents,
  admin: {
    group: 'Archive',
    useAsTitle: 'title',
    defaultColumns: ['title', 'kind', 'occurredAt', 'language', 'needsReview'],
  },
  enableQueryPresets: true,
  llmInstructions:
    'Personal journal entries in Arabic, English or both. Read-only for agents: find and count only. Use subjects to see the works and people an entry is about.',
  trash: true,
  versions: { maxPerDoc: 50 },
  hooks: {
    beforeChange: [
      ({ data, originalDoc }) => {
        const fingerprint = contentFingerprint({ ...originalDoc, ...data })
        if (fingerprint === undefined) return data
        return { ...data, processing: { ...data.processing, contentFingerprint: fingerprint } }
      },
    ],
    beforeDelete: [
      async ({ id, req }) => {
        await req.payload.delete({
          collection: 'mentions',
          where: { entry: { equals: id } },
          overrideAccess: true,
          req,
        })
      },
    ],
  },
  fields: [
    {
      type: 'tabs',
      tabs: [
        {
          label: 'Write',
          fields: [
            {
              type: 'row',
              fields: [
                {
                  name: 'title',
                  type: 'text',
                  required: true,
                  admin: { ...bidi, width: '70%' },
                },
                {
                  name: 'kind',
                  type: 'select',
                  required: true,
                  options: ['diary', 'reflection', 'dream', 'poem', 'correspondence'],
                  admin: { width: '30%' },
                },
              ],
            },
            {
              name: 'body',
              type: 'textarea',
              required: true,
              admin: { className: ENTRY_BODY_CLASS },
            },
          ],
        },
        {
          label: 'Context & Links',
          fields: [
            {
              type: 'row',
              fields: [
                { name: 'occurredAt', type: 'date', validate: validateCalendarDate },
                datePrecisionField(),
                { name: 'observedAt', type: 'date', validate: validateCalendarDate },
              ],
            },
            {
              name: 'subjects',
              type: 'relationship',
              relationTo: ['works', 'people'],
              hasMany: true,
            },
            {
              name: 'attachments',
              type: 'upload',
              relationTo: 'private-media',
              hasMany: true,
            },
            {
              name: 'sourceUrl',
              type: 'text',
              admin: { condition: (data) => data.kind === 'reflection' },
            },
            {
              name: 'correspondence',
              type: 'group',
              admin: { condition: (data) => data.kind === 'correspondence' },
              fields: [
                { name: 'sender', type: 'text', admin: bidi },
                { name: 'recipient', type: 'text', admin: bidi },
                { name: 'threadRef', type: 'text' },
              ],
            },
          ],
        },
        {
          label: 'Backlinks',
          fields: [
            {
              name: 'mentions',
              type: 'join',
              collection: 'mentions',
              on: 'entry',
              admin: {
                allowCreate: false,
                defaultColumns: ['verbatimExcerpt', 'voiceType', 'stance', 'occurredAt'],
              },
            },
            {
              name: 'lifeEvents',
              type: 'join',
              collection: 'life-events',
              on: 'sourceEntries',
              admin: {
                allowCreate: false,
                defaultColumns: ['title', 'occurredAt', 'datePrecision', 'status'],
              },
            },
          ],
        },
      ],
    },
    { name: 'needsReview', type: 'checkbox', defaultValue: false, admin: { position: 'sidebar' } },
    {
      name: 'language',
      type: 'select',
      options: languages,
      defaultValue: 'ar-eg',
      admin: { position: 'sidebar' },
    },
    {
      type: 'collapsible',
      label: 'Processing',
      admin: { position: 'sidebar', initCollapsed: true },
      fields: [
        {
          name: 'processing',
          type: 'group',
          fields: [
            { name: 'contentFingerprint', type: 'text', admin: { readOnly: true } },
            { name: 'lastExtractedFingerprint', type: 'text', admin: { readOnly: true } },
            { name: 'importRef', type: 'text', admin: { readOnly: true } },
          ],
        },
      ],
    },
  ],
} satisfies CollectionConfig
