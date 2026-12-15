export const LOCALE_METADATA = {
  en: { nativeName: 'English', dir: 'ltr', ogLocale: 'en_US' },
  ar: { nativeName: 'العربية', dir: 'rtl', ogLocale: 'ar_AR' },
} as const

export type Locale = keyof typeof LOCALE_METADATA

export const SUPPORTED_LOCALES = ['en', 'ar'] as const satisfies readonly Locale[]

export const DEFAULT_LOCALE: Locale = 'en'

export const isRtlLocale = (locale: Locale) => LOCALE_METADATA[locale].dir === 'rtl'
