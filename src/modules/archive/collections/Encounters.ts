import { ValidationError, type CollectionBeforeValidateHook, type CollectionConfig } from 'payload'

import { privateAccess } from '@/core/server/access'
import type { Encounter } from '@/payload-types'

import { requireEpisodicSource } from './episode-target'
import { bidi, datePrecisionField, keyHooks, ownerBacklink, validateCalendarDate } from './fields'

const invalidNumber = (value: number | null | undefined, min: number) =>
  value != null && (!Number.isSafeInteger(value) || value < min)

const validRating = ({ rating, ratingScope, activity }: Partial<Encounter>) =>
  rating == null ? ratingScope == null && activity !== 'rated' : ratingScope != null

const missingSeason = ({ episodeNumber, ratingScope, seasonNumber }: Partial<Encounter>) =>
  (episodeNumber != null || ratingScope === 'season') && seasonNumber == null

const missingEpisode = ({ episodeNumber, ratingScope, episodeTitle }: Partial<Encounter>) =>
  (Boolean(episodeTitle) || ratingScope === 'episode') && episodeNumber == null

const validateEncounter: CollectionBeforeValidateHook<Encounter> = ({ data, originalDoc, req }) => {
  const encounter = { ...originalDoc, ...data }
  const { occurredAt, datePrecision = 'unknown', seasonNumber, episodeNumber } = encounter
  const reject = (path: string, message: string) =>
    new ValidationError({
      collection: 'encounters',
      errors: [{ path, message }],
      req,
    })
  if (Boolean(occurredAt) === (datePrecision === 'unknown')) {
    throw reject('occurredAt', 'Supply a date only for a known date precision.')
  }
  if (invalidNumber(seasonNumber, 0)) {
    throw reject('seasonNumber', 'Use a whole season number, including zero for specials.')
  }
  if (invalidNumber(episodeNumber, 1)) {
    throw reject('episodeNumber', 'Use a positive whole episode number.')
  }
  if (!validRating(encounter)) {
    throw reject('ratingScope', 'Supply both a rating and its scope, or neither.')
  }
  if (missingSeason(encounter)) {
    throw reject('seasonNumber', 'Identify the season.')
  }
  if (missingEpisode(encounter)) {
    throw reject('episodeNumber', 'Identify the episode.')
  }
  return data
}

const precision = datePrecisionField()

export const Encounters = {
  slug: 'encounters',
  access: privateAccess,
  admin: {
    group: 'Brain',
    defaultColumns: ['source', 'activity', 'occurredAt', 'rating', 'origin'],
  },
  indexes: [{ fields: ['origin', 'externalEventKey'], unique: true }],
  hooks: { beforeValidate: [validateEncounter], beforeChange: [requireEpisodicSource] },
  fields: [
    { name: 'source', type: 'relationship', relationTo: 'sources', required: true },
    {
      name: 'activity',
      type: 'select',
      required: true,
      options: ['watched', 'read', 'listened', 'rated', 'other'],
    },
    { name: 'occurredAt', type: 'date', validate: validateCalendarDate },
    {
      ...precision,
      required: true,
      defaultValue: 'unknown',
      options: [...precision.options.filter((option) => option !== 'undated'), 'unknown'],
    },
    { name: 'seasonNumber', type: 'number', min: 0 },
    { name: 'episodeNumber', type: 'number', min: 1 },
    { name: 'episodeTitle', type: 'text', admin: bidi },
    { name: 'rating', type: 'number', min: 0, max: 10 },
    { name: 'ratingScope', type: 'select', options: ['work', 'season', 'episode'] },
    {
      name: 'origin',
      type: 'select',
      required: true,
      defaultValue: 'manual',
      options: ['manual', 'trakt', 'goodreads', 'google-books', 'other'],
    },
    {
      name: 'externalEventKey',
      type: 'text',
      hooks: keyHooks(),
    },
    ownerBacklink('entries', 'encounters'),
    ownerBacklink('inquiries', 'encounters'),
  ],
} satisfies CollectionConfig
