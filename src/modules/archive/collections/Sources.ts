import type { CollectionConfig, TextField } from 'payload'

import { adminOnlyField, archiveCreateForAgents } from '@/core/server/access'

import { languages, sourceTypes } from '../model/archive-options'
import { lockEntryLinks, unlinkFromEntries } from './entry-links'
import { keepEpisodeTargets } from './episode-target'
import { aliasesField, bidi, keyHooks, ownerBacklink } from './fields'

const providerId = (name: string, pattern = /^[1-9]\d*$/) =>
  ({
    name,
    type: 'text',
    unique: true,
    access: adminOnlyField,
    hooks: keyHooks(),
    validate: (value) =>
      value == null || pattern.test(value) || 'Use a canonical provider identifier.',
  }) satisfies TextField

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
      keepEpisodeTargets,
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
      name: 'identifiers',
      type: 'group',
      fields: [
        providerId('traktMovieId'),
        providerId('traktShowId'),
        providerId('tmdbMovieId'),
        providerId('tmdbShowId'),
        providerId('googleBooksId', /^\S+$/),
        providerId('isbn10', /^\d{9}[\dX]$/),
        providerId('isbn13', /^97[89]\d{10}$/),
        providerId('goodreadsBookId'),
        providerId('goodreadsWorkId'),
      ],
    },
    {
      name: 'provenance',
      type: 'array',
      access: adminOnlyField,
      fields: [
        {
          name: 'provider',
          type: 'select',
          required: true,
          options: ['manual', 'trakt', 'tmdb', 'google-books', 'goodreads', 'isbn'],
        },
        { name: 'url', type: 'text' },
        { name: 'retrievedAt', type: 'date' },
      ],
    },
    { name: 'originalTitle', type: 'text', admin: bidi, access: adminOnlyField },
    { name: 'originalLanguage', type: 'text', access: adminOnlyField },
    {
      name: 'translations',
      type: 'array',
      access: adminOnlyField,
      fields: [
        { name: 'language', type: 'text', required: true },
        { name: 'title', type: 'text', required: true, admin: bidi },
      ],
    },
    {
      name: 'edition',
      type: 'group',
      access: adminOnlyField,
      fields: [
        { name: 'label', type: 'text', admin: bidi },
        { name: 'publisher', type: 'text', admin: bidi },
        { name: 'year', type: 'number' },
        { name: 'language', type: 'text' },
        { name: 'translator', type: 'text', admin: bidi },
      ],
    },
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
        ownerBacklink('encounters', 'source'),
        ownerBacklink('inquiries', 'sources'),
        ownerBacklink('projects', 'sources'),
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
