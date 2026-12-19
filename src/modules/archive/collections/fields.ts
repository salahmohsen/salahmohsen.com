import {
  validations,
  type ArrayField,
  type CollectionSlug,
  type DateFieldValidation,
  type FieldHook,
  type GroupField,
  type JoinField,
  type RelationshipField,
  type SelectField,
  type TextareaFieldValidation,
} from 'payload'

import { adminOnlyField, isAdminUserField } from '@/core/server/access'
import { BIDI_AUTO_CLASS } from '@/shared/config/adminClasses'

import { datePrecisions } from '../model/archive-options'
import { requireLiveEntries } from './entry-links'

export const bidi = { className: BIDI_AUTO_CLASS } as const

export const ownerField = { ...adminOnlyField, read: isAdminUserField }

const trimKey: FieldHook = ({ value }) => (typeof value === 'string' ? value.trim() || null : value)

export const keyHooks = () => ({ beforeValidate: [trimKey] })

export const engineField = () =>
  ({
    name: 'engine',
    type: 'group',
    access: adminOnlyField,
    fields: [
      { name: 'version', type: 'text' },
      { name: 'model', type: 'text' },
      { name: 'inputFingerprint', type: 'text' },
      { name: 'generatedAt', type: 'date' },
      { name: 'idempotencyKey', type: 'text', unique: true, hooks: keyHooks() },
    ],
  }) satisfies GroupField

export const selection = (relationTo: CollectionSlug, name: string = relationTo) =>
  ({
    name,
    type: 'relationship',
    relationTo,
    hasMany: true,
    ...(relationTo === 'entries' && { hooks: { beforeChange: [requireLiveEntries] } }),
  }) satisfies RelationshipField

export const ownerBacklink = (collection: CollectionSlug, on: string) =>
  ({
    name: collection,
    type: 'join',
    collection,
    on,
    access: { read: isAdminUserField },
    admin: { allowCreate: false },
  }) satisfies JoinField

export const aliasesField = () =>
  ({
    name: 'aliases',
    type: 'array',
    fields: [{ name: 'value', type: 'text', required: true, admin: bidi }],
  }) satisfies ArrayField

export const datePrecisionField = () =>
  ({
    name: 'datePrecision',
    type: 'select',
    options: [...datePrecisions],
    defaultValue: 'exact',
  }) satisfies SelectField

const isoCalendarDate = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/

export const validateCalendarDate: DateFieldValidation = (value, options) => {
  const standard = validations.date(value, options)
  if (standard !== true || typeof value !== 'string') return standard
  const match = isoCalendarDate.exec(value)
  if (!match) return true
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const parsed = new Date(Date.UTC(year, month - 1, day))
  const isRealDate =
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  return isRealDate || `${year}-${match[2]}-${match[3]} is not a real calendar date.`
}

const calendarDay = (value: unknown) => {
  if (typeof value !== 'string' && typeof value !== 'number' && !(value instanceof Date)) {
    return undefined
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
}

/** Chapter `endDate` validator: a real calendar date that is not before the row's `startDate`; an empty end means ongoing. */
export const validateChapterEnd: DateFieldValidation = (value, options) => {
  const standard = validateCalendarDate(value, options)
  if (standard !== true) return standard
  const end = calendarDay(value)
  const start = calendarDay((options.siblingData as { startDate?: unknown } | undefined)?.startDate)
  if (end === undefined || start === undefined) return true
  return end >= start || 'A chapter cannot end before it starts.'
}

/** `textarea` required check that also rejects text that is only whitespace. */
export const requiredTrimmed: TextareaFieldValidation = (value, options) => {
  const standard = validations.textarea(value, options)
  return standard === true && typeof value === 'string' && value.trim() === ''
    ? options.req.t('validation:required')
    : standard
}
export const archiveContext = () =>
  ({
    name: 'archiveContext',
    type: 'ui',
    admin: { components: { Field: '/modules/archive/ui/evidence#ArchiveContext' } },
  }) as const
