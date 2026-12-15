import { DEFAULT_LOCALE, LOCALE_METADATA, SUPPORTED_LOCALES, type Locale } from '../config/locale'
import { localizePath, stripLocalePrefix } from './locale'

const normalizeOrigin = (origin: string) => origin.replace(/\/+$/, '')

const normalizePath = (pathname: string) => {
  const bare = stripLocalePrefix(pathname)
  return bare.length > 1 ? bare.replace(/\/+$/, '') : bare
}

const localizedUrl = (origin: string, locale: Locale, pathname: string) =>
  `${normalizeOrigin(origin)}${localizePath(locale, normalizePath(pathname))}`

/** The `head()` links and meta that tell search engines which page is canonical and which locales exist. */
export const localeHead = ({
  origin,
  pathname,
  locale,
}: {
  origin: string
  pathname: string
  locale: Locale
}) => ({
  links: [
    { rel: 'canonical', href: localizedUrl(origin, locale, pathname) },
    ...SUPPORTED_LOCALES.map((alternate) => ({
      rel: 'alternate',
      hrefLang: alternate,
      href: localizedUrl(origin, alternate, pathname),
    })),
    {
      rel: 'alternate',
      hrefLang: 'x-default',
      href: localizedUrl(origin, DEFAULT_LOCALE, pathname),
    },
  ],
  meta: [
    { property: 'og:locale', content: LOCALE_METADATA[locale].ogLocale },
    ...SUPPORTED_LOCALES.filter((alternate) => alternate !== locale).map((alternate) => ({
      property: 'og:locale:alternate',
      content: LOCALE_METADATA[alternate].ogLocale,
    })),
  ],
})
