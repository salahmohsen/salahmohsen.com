import {
  BlockquoteFeature,
  BoldFeature,
  createServerFeature,
  HeadingFeature,
  InlineToolbarFeature,
  ItalicFeature,
  LinkFeature,
  lexicalEditor,
  OrderedListFeature,
  ParagraphFeature,
  UnorderedListFeature,
  UploadFeature,
} from '@payloadcms/richtext-lexical'
import { validations, type CollectionConfig, type RichTextField } from 'payload'

import {
  adminOnlyField,
  archiveTrashHiddenFromAgents,
  isAdminUserField,
} from '@/core/server/access'
import { ENTRY_BODY_CLASS } from '@/shared/config/adminClasses'

import { markLostGrounds } from './knowledge/claim-candidates'
import { entryKinds, languages } from '../model/archive-options'
import { hasEntryTextContent } from '../model/entry-text'
import { correspondenceField, guardMessageRestore, isCorrespondence } from './entry-correspondence'
import {
  entryBeforeChange,
  lockEntryLinks,
  omitDeletedUploads,
  unlinkFromEntries,
} from './entry-links'
import {
  archiveContext,
  bidi,
  datePrecisionField,
  ownerBacklink,
  ownerField,
  selection,
  validateCalendarDate,
} from './fields'

const PrivateUploadsFeature = createServerFeature({
  key: 'privateUploads',
  dependencies: ['upload'],
  feature: { ClientFeature: '/modules/archive/ui/private-uploads#PrivateUploadsFeatureClient' },
})

const SideNoteFeature = createServerFeature({
  key: 'sideNote',
  feature: { ClientFeature: '/modules/archive/ui/side-note-lexical#SideNoteFeatureClient' },
})

const validateEntryBody: RichTextField['validate'] = async (value, options) => {
  const standard = await validations.richText(value, options)
  if (standard !== true) return standard
  return hasEntryTextContent(value) ? true : options.req.t('validation:required')
}

export const Entries = {
  slug: 'entries',
  access: archiveTrashHiddenFromAgents,
  admin: {
    group: 'Brain',
    useAsTitle: 'title',
    defaultColumns: ['title', 'kind', 'occurredAt', 'language', 'needsReview'],
    listSearchableFields: ['title', 'bodyText'],
  },
  enableQueryPresets: true,
  llmInstructions:
    'Personal journal entries in Arabic, English or both. Read-only for agents: find and count only. Read bodyText, the canonical plain text with block prefixes (## heading, > quote, - bullet, 1. number); the rich body is not available to agents. Use subjects to see the sources and people an entry is about. For correspondence, bodyText is the whole thread. Each message is a `[YYYY-MM-DD | outbound | Owner]` or `[YYYY-MM-DD | inbound | <person name>]` line, then its text. Owner is the archive author. Every person who sent a message is in subjects. correspondence.channel and correspondence.threadRef are readable; individual messages are not.',
  trash: true,
  versions: { maxPerDoc: 50 },
  hooks: {
    afterRead: [
      omitDeletedUploads,
      ({ doc, req }) => {
        if (req.user?.collection === 'agents' && doc.correspondence) {
          delete doc.correspondence.messages
        }
        return doc
      },
    ],
    afterDelete: [unlinkFromEntries('entries')],
    beforeOperation: [lockEntryLinks],
    beforeChange: [guardMessageRestore, entryBeforeChange],
    beforeDelete: [
      async ({ id, req }) => {
        await markLostGrounds(req, id)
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
    archiveContext(),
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
              admin: { className: ENTRY_BODY_CLASS, condition: (data) => !isCorrespondence(data) },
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
                  LinkFeature({
                    enabledCollections: ['people', 'sources', 'entries', 'life-events'],
                  }),
                  UploadFeature({ enabledCollections: ['private-media'] }),
                  PrivateUploadsFeature(),
                  SideNoteFeature(),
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
            correspondenceField,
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
            { name: 'writtenAt', type: 'date', validate: validateCalendarDate },
            {
              name: 'subjects',
              type: 'relationship',
              relationTo: ['sources', 'people'],
              hasMany: true,
            },
            { ...selection('encounters'), access: ownerField },
            { name: 'sourceUrl', type: 'text' },
          ],
        },
        {
          label: 'Backlinks',
          fields: [
            ownerBacklink('inquiries', 'entries'),
            ownerBacklink('projects', 'entries'),
            {
              name: 'mentions',
              label: 'Evidence',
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
    {
      name: 'occurredAt',
      type: 'date',
      validate: validateCalendarDate,
      admin: { position: 'sidebar' },
    },
    { ...datePrecisionField(), admin: { position: 'sidebar' } },
    {
      name: 'language',
      type: 'select',
      options: [...languages],
      defaultValue: 'ar-eg',
      admin: { position: 'sidebar' },
    },
    { name: 'needsReview', type: 'checkbox', defaultValue: false, admin: { position: 'sidebar' } },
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
            { name: 'extractionVersion', type: 'text', access: adminOnlyField },
            { name: 'lastExtractedAt', type: 'date', access: adminOnlyField },
            {
              name: 'importRef',
              type: 'text',
              access: ownerField,
              admin: { readOnly: true },
            },
          ],
        },
      ],
    },
  ],
} satisfies CollectionConfig
