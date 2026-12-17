import {
  BlockquoteFeature,
  BoldFeature,
  HeadingFeature,
  InlineToolbarFeature,
  ItalicFeature,
  LinkFeature,
  lexicalEditor,
  OrderedListFeature,
  ParagraphFeature,
  UnorderedListFeature,
} from '@payloadcms/richtext-lexical'
import { validations, type CollectionConfig, type RichTextField } from 'payload'

import {
  adminOnlyField,
  archiveTrashHiddenFromAgents,
  isAdminUserField,
} from '@/core/server/access'
import { ENTRY_BODY_CLASS } from '@/shared/config/adminClasses'

import { contentFingerprint } from '../model/content-fingerprint'
import { extractEntryText, hasEntryTextContent } from '../model/entry-text'
import { correspondenceDirections, entryKinds, languages } from '../model/archive-options'
import { bidi, datePrecisionField, validateCalendarDate } from './fields'

const validateEntryBody: RichTextField['validate'] = async (value, options) => {
  const standard = await validations.richText(value, options)
  if (standard !== true) return standard
  return hasEntryTextContent(value) ? true : options.req.t('validation:required')
}

export const Entries = {
  slug: 'entries',
  access: archiveTrashHiddenFromAgents,
  admin: {
    group: 'Archive',
    useAsTitle: 'title',
    defaultColumns: ['title', 'kind', 'occurredAt', 'language', 'needsReview'],
    listSearchableFields: ['title', 'bodyText'],
  },
  enableQueryPresets: true,
  llmInstructions:
    'Personal journal entries in Arabic, English or both. Read-only for agents: find and count only. Read bodyText, the canonical plain text with block prefixes (## heading, > quote, - bullet, 1. number); the rich body is not available to agents. Use subjects to see the sources and people an entry is about.',
  trash: true,
  versions: { maxPerDoc: 50 },
  hooks: {
    beforeChange: [
      ({ data, originalDoc }) => {
        const merged = { ...originalDoc, ...data }
        const bodyText = extractEntryText(merged.body) ?? null
        const fingerprint =
          bodyText === null ? undefined : contentFingerprint({ ...merged, bodyText })
        if (fingerprint === undefined) return { ...data, bodyText }
        return {
          ...data,
          bodyText,
          processing: { ...data.processing, contentFingerprint: fingerprint },
        }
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
                  options: [...entryKinds],
                  admin: { width: '30%' },
                },
              ],
            },
            {
              name: 'body',
              type: 'richText',
              required: true,
              access: { read: isAdminUserField },
              admin: { className: ENTRY_BODY_CLASS },
              validate: validateEntryBody,
              editor: lexicalEditor({
                features: [
                  ParagraphFeature(),
                  HeadingFeature({ enabledHeadingSizes: ['h2', 'h3'] }),
                  BoldFeature(),
                  ItalicFeature(),
                  BlockquoteFeature(),
                  UnorderedListFeature(),
                  OrderedListFeature(),
                  LinkFeature({ enabledCollections: [] }),
                  InlineToolbarFeature(),
                ],
                admin: {
                  hideGutter: true,
                  hideAddBlockButton: true,
                  hideDraggableBlockElement: true,
                  hideInsertParagraphAtEnd: true,
                  placeholder: 'Write freely…',
                },
              }),
            },
            {
              name: 'bodyText',
              type: 'textarea',
              admin: { hidden: true, disabled: { column: true, groupBy: true, bulkEdit: true } },
              validate: () => true,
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
                { name: 'writtenAt', type: 'date', validate: validateCalendarDate },
              ],
            },
            {
              name: 'subjects',
              type: 'relationship',
              relationTo: ['sources', 'people'],
              hasMany: true,
            },
            {
              name: 'attachments',
              type: 'upload',
              relationTo: 'private-media',
              hasMany: true,
            },
            { name: 'sourceUrl', type: 'text' },
            {
              name: 'correspondence',
              type: 'group',
              admin: { condition: (data) => data.kind === 'correspondence' },
              fields: [
                { name: 'sender', type: 'text', admin: bidi },
                { name: 'recipient', type: 'text', admin: bidi },
                { name: 'threadRef', type: 'text' },
                { name: 'direction', type: 'select', options: [...correspondenceDirections] },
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
      options: [...languages],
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
            {
              name: 'importRef',
              type: 'text',
              access: { ...adminOnlyField, read: isAdminUserField },
              admin: { readOnly: true },
            },
          ],
        },
      ],
    },
  ],
} satisfies CollectionConfig
