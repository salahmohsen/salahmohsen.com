import type { Locale } from '../locale'
import { ar } from './ar'
import { en } from './en'
import type { Shape } from './shape'

declare module 'use-intl' {
  interface AppConfig {
    Locale: Locale
    Messages: typeof en
  }
}

const catalogs: Record<Locale, Shape<typeof en>> = { en, ar }

/** The message catalog of `locale`, typed as the English one so keys and arguments are checked everywhere. */
export const getMessages = (locale: Locale) =>
  // WARNING: the cast holds only while messages.unit.test.ts passes: it checks every key and placeholder of `ar` against `en`.
  catalogs[locale] as typeof en
