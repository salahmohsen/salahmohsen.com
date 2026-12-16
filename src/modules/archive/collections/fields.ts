import type { ArrayField, SelectField } from 'payload'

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
