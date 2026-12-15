import { describe, expect, it } from 'vitest'

import {
  defaultLocaleRedirectHref,
  localeFromPathname,
  localizePath,
  stripLocalePrefix,
} from './locale'

describe('localeFromPathname', () => {
  it.each([
    ['/', 'en'],
    ['', 'en'],
    ['/en', 'en'],
    ['/ar', 'ar'],
    ['/ar/', 'ar'],
    ['/ar/work', 'ar'],
    ['/arabic', 'en'],
    ['/artists', 'en'],
    ['/work/ar', 'en'],
    ['/AR', 'en'],
  ])('%s is %s', (pathname, locale) => {
    expect(localeFromPathname(pathname)).toBe(locale)
  })
})

describe('stripLocalePrefix', () => {
  it.each([
    ['/', '/'],
    ['', '/'],
    ['/en', '/'],
    ['/ar', '/'],
    ['/ar/', '/'],
    ['/ar/work', '/work'],
    ['/en/work/one', '/work/one'],
    ['/arabic', '/arabic'],
    ['/work/ar', '/work/ar'],
    ['/admin', '/admin'],
    ['/en//evil.com', '/evil.com'],
    ['/ar///test', '/test'],
    ['//evil.com', '/evil.com'],
  ])('%s becomes %s', (pathname, stripped) => {
    expect(stripLocalePrefix(pathname)).toBe(stripped)
  })
})

describe('defaultLocaleRedirectHref', () => {
  it.each([
    ['/en', '', '', '/'],
    ['/en/about', '', '', '/about'],
    ['/en/about', '?q=1', 'top', '/about?q=1#top'],
    ['/en/قسم', '', '', '/%D9%82%D8%B3%D9%85'],
    ['/en/a b', '', '', '/a%20b'],
    ['/en/a%3Fb%23c', '', '', '/a%3Fb%23c'],
    ['/en/100%25', '', '', '/100%25'],
    ['/en/a%5Cb', '', '', '/a%5Cb'],
    ['/en/work', '?q=%D9%82', 'قسم', '/work?q=%D9%82#%D9%82%D8%B3%D9%85'],
    ['/en//evil.com', '', '', '/evil.com'],
    ['/ar///test', '', '', '/test'],
  ])('%s%s#%s redirects to %s', (pathname, searchStr, hash, href) => {
    expect(defaultLocaleRedirectHref({ pathname, searchStr, hash })).toBe(href)
  })
})

describe('localizePath', () => {
  it.each([
    ['en', '/', '/'],
    ['en', '/work', '/work'],
    ['en', '/ar/work', '/work'],
    ['en', '/work?q=1#top', '/work?q=1#top'],
    ['ar', '/', '/ar'],
    ['ar', '/work', '/ar/work'],
    ['ar', '/ar/work', '/ar/work'],
    ['ar', '/en/work', '/ar/work'],
    ['ar', '/?q=1', '/ar?q=1'],
    ['ar', '/work?q=1#top', '/ar/work?q=1#top'],
    ['ar', '/arabic', '/ar/arabic'],
  ] as const)('%s: %s becomes %s', (locale, path, localized) => {
    expect(localizePath(locale, path)).toBe(localized)
  })

  it.each([
    'https://example.com/work',
    'http://example.com',
    'mailto:me@example.com',
    'tel:+201000000000',
    '#contact',
    '//cdn.example.com/a.png',
    'work',
    '/admin',
    '/admin/collections/users',
    '/api/users/me',
    '/_serverFn/abc?x=1',
  ])('leaves %s alone', (path) => {
    expect(localizePath('ar', path)).toBe(path)
  })

  it('treats a path that only starts like a Payload prefix as a page', () => {
    expect(localizePath('ar', '/administration')).toBe('/ar/administration')
  })
})
