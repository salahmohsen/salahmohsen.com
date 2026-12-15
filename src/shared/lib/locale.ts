import { DEFAULT_LOCALE, isLocale, NON_LOCALIZED_PREFIXES, type Locale } from '../config/locale'

const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i

const firstSegment = (pathname: string) => pathname.split('/')[1] ?? ''

const splitSuffix = (path: string) => {
  const index = path.search(/[?#]/)
  return index === -1 ? ([path, ''] as const) : ([path.slice(0, index), path.slice(index)] as const)
}

/** The locale named by the first path segment, or the default when it names none. */
export const localeFromPathname = (pathname: string) => {
  const segment = firstSegment(pathname)
  return isLocale(segment) ? segment : DEFAULT_LOCALE
}

/** Removes a leading locale segment on a segment boundary, so `/arabic` stays as it is. */
export const stripLocalePrefix = (pathname: string) => {
  const segment = firstSegment(pathname)
  if (!isLocale(segment)) return pathname || '/'
  return pathname.slice(segment.length + 1) || '/'
}

const isNonLocalized = (pathname: string) =>
  NON_LOCALIZED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))

/** Puts an internal path in `locale`. English stays unprefixed; external links and Payload paths pass through. */
export const localizePath = (locale: Locale, path: string) => {
  if (!path.startsWith('/') || EXTERNAL.test(path)) return path
  const [pathname, suffix] = splitSuffix(path)
  if (isNonLocalized(pathname)) return path
  const bare = stripLocalePrefix(pathname)
  if (locale === DEFAULT_LOCALE) return `${bare}${suffix}`
  return `/${locale}${bare === '/' ? '' : bare}${suffix}`
}
