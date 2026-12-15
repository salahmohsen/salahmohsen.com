export const LOCALE_METADATA = {
  en: { nativeName: 'English', dir: 'ltr', ogLocale: 'en_US' },
  ar: { nativeName: 'العربية', dir: 'rtl', ogLocale: 'ar_AR' },
} as const

export type Locale = keyof typeof LOCALE_METADATA

export const SUPPORTED_LOCALES = ['en', 'ar'] as const satisfies readonly Locale[]

export const DEFAULT_LOCALE: Locale = 'en'

/** Path prefixes owned by Payload and TanStack Start, which never take a locale prefix. */
export const NON_LOCALIZED_PREFIXES = ['/admin', '/api', '/_serverFn'] as const

export const isLocale = (value: unknown): value is Locale =>
  SUPPORTED_LOCALES.some((locale) => locale === value)

export type LocaleDirection = (typeof LOCALE_METADATA)[Locale]['dir']

export const getLocaleDirection = (locale: Locale) => LOCALE_METADATA[locale].dir

export const isRtlLocale = (locale: Locale) => getLocaleDirection(locale) === 'rtl'
