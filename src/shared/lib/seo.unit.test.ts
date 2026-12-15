import { describe, expect, it } from 'vitest'

import { localeHead } from './seo'

const alternates = (links: ReturnType<typeof localeHead>['links']) =>
  Object.fromEntries(
    links.filter((link) => link.rel === 'alternate').map((link) => [link.hrefLang, link.href]),
  )

describe('localeHead', () => {
  it.each([
    ['/', 'en', 'https://example.com/', 'https://example.com/ar'],
    ['/work/one', 'en', 'https://example.com/work/one', 'https://example.com/ar/work/one'],
    ['/ar', 'ar', 'https://example.com/ar', 'https://example.com/'],
    ['/ar/projects', 'ar', 'https://example.com/ar/projects', 'https://example.com/projects'],
    ['/ar/projects/', 'ar', 'https://example.com/ar/projects', 'https://example.com/projects'],
  ] as const)('%s in %s', (pathname, locale, own, other) => {
    const { links } = localeHead({ origin: 'https://example.com/', pathname, locale })
    const english = locale === 'en' ? own : other
    const arabic = locale === 'ar' ? own : other

    expect(links[0]).toEqual({ rel: 'canonical', href: own })
    expect(alternates(links)).toEqual({ en: english, ar: arabic, 'x-default': english })
  })

  it.each([
    ['en', 'en_US', 'ar_AR'],
    ['ar', 'ar_AR', 'en_US'],
  ] as const)('%s declares og:locale %s and alternate %s', (locale, own, other) => {
    expect(localeHead({ origin: 'https://example.com', pathname: '/', locale }).meta).toEqual([
      { property: 'og:locale', content: own },
      { property: 'og:locale:alternate', content: other },
    ])
  })
})
