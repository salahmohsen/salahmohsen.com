import type { LocalizationConfig } from 'payload'

import {
  DEFAULT_LOCALE,
  isRtlLocale,
  LOCALE_METADATA,
  SUPPORTED_LOCALES,
} from '@/shared/config/locale'

export const localization = {
  locales: SUPPORTED_LOCALES.map((code) => ({
    code,
    label: LOCALE_METADATA[code].nativeName,
    rtl: isRtlLocale(code),
  })),
  defaultLocale: DEFAULT_LOCALE,
  fallback: true,
} satisfies LocalizationConfig
