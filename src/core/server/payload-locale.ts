import { DEFAULT_LOCALE, type Locale } from '@/shared/config/locale'

/** A document read with `fallbackLocale: false`: a field with no translation in the asked language is absent or `null`. */
export type NullableLocalized<T, K extends keyof T> = Omit<T, K> & { [P in K]?: T[P] | null }

/**
 * The Local API options for reading in a locale the router has already validated. English backs up a missing
 * translation unless the caller passes `false`, and collection access rules always apply.
 */
export const localeOptions = (locale: Locale, fallbackLocale: Locale | false = DEFAULT_LOCALE) => ({
  locale,
  fallbackLocale,
  overrideAccess: false as const,
})
