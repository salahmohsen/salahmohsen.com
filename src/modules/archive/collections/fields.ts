import { validations, type ArrayField, type DateFieldValidation, type SelectField } from 'payload'

import { BIDI_AUTO_CLASS } from '@/shared/config/adminClasses'

export const bidi = { className: BIDI_AUTO_CLASS } as const

export const languages = ['ar-eg', 'ar-msa', 'en', 'mixed']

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
    options: ['exact', 'month', 'year', 'circa', 'undated'],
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
