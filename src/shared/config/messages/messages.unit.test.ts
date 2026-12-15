import { createTranslator } from 'use-intl/core'
import { describe, expect, it } from 'vitest'

import { SUPPORTED_LOCALES, type Locale } from '../locale'
import { getMessages } from '.'

type Tree = { readonly [key: string]: string | Tree }

const leaves = (root: Tree) => {
  const found = new Map<string, string>()
  const visit = (tree: Tree, prefix: string) => {
    for (const [key, value] of Object.entries(tree)) {
      if (typeof value === 'string') found.set(`${prefix}${key}`, value)
      else visit(value, `${prefix}${key}.`)
    }
  }
  visit(root, '')
  return [...found]
}

const BRANCHING = /^(?:plural|selectordinal|select)$/

const placeholders = (message: string) => {
  const names = new Set<string>()
  let index = 0

  const skipSpace = () => {
    while (/\s/.test(message[index] ?? '')) index += 1
  }
  const word = () => {
    const start = index
    while (/\w/.test(message[index] ?? '')) index += 1
    return message.slice(start, index)
  }
  const skipBraces = () => {
    let depth = 0
    do {
      if (message[index] === '{') depth += 1
      if (message[index] === '}') depth -= 1
      index += 1
    } while (depth > 0 && index < message.length)
  }
  const text = () => {
    while (index < message.length && message[index] !== '}') {
      if (message[index] === '{') argument()
      else index += 1
    }
  }
  const argument = () => {
    index += 1
    skipSpace()
    names.add(word())
    skipSpace()
    if (message[index] === ',') {
      index += 1
      skipSpace()
      const branching = BRANCHING.test(word())
      while (index < message.length && message[index] !== '}') {
        if (message[index] !== '{') index += 1
        else if (branching) {
          index += 1
          text()
          index += 1
        } else skipBraces()
      }
    }
    index += 1
  }

  text()
  return [...names].sort()
}

const catalog = (locale: Locale) => leaves(getMessages(locale))

const values = { language: 'English', count: 3, date: new Date(0) }

describe('message catalogs', () => {
  it('give every locale the same keys', () => {
    const keys = catalog('en').map(([path]) => path)

    for (const locale of SUPPORTED_LOCALES) {
      expect(catalog(locale).map(([path]) => path)).toEqual(keys)
    }
  })

  it('use the same placeholders in every locale', () => {
    const english = Object.fromEntries(
      catalog('en').map(([path, message]) => [path, placeholders(message)]),
    )

    for (const locale of SUPPORTED_LOCALES) {
      for (const [path, message] of catalog(locale)) {
        expect({ locale, path, placeholders: placeholders(message) }).toEqual({
          locale,
          path,
          placeholders: english[path],
        })
      }
    }
  })

  it.each(SUPPORTED_LOCALES)('format every %s message', (locale) => {
    const translator = createTranslator({ locale, messages: getMessages(locale), now: new Date(0) })

    for (const [path, message] of catalog(locale)) {
      const formatted = translator(path as Parameters<typeof translator>[0], values)
      expect(formatted, path).not.toBe(path)
      expect(formatted, path).not.toContain('{')
      expect(message.trim(), path).not.toBe('')
    }
  })
})

describe('placeholders', () => {
  it.each([
    ['Hello {name}', ['name']],
    ['{count, number} of {total}', ['count', 'total']],
    ['{date, date, short}', ['date']],
    ['{count, plural, one {item} other {# items}}', ['count']],
    ['{count, plural, one {{name} has one} other {{name} has #}}', ['count', 'name']],
    ['{count, plural, zero {لا عناصر} one {عنصر واحد} few {# عناصر} other {# عنصر}}', ['count']],
    ['{gender, select, male {he} other {{name}}}', ['gender', 'name']],
    ['{count, plural, offset:1 =0 {none} one {item} other {# items}}', ['count']],
  ])('%s uses %j', (message, expected) => {
    expect(placeholders(message)).toEqual(expected)
  })
})

describe('Arabic plurals', () => {
  const messages = {
    items:
      '{count, plural, zero {لا عناصر} one {عنصر واحد} two {عنصران} few {# عناصر} many {# عنصرًا} other {# عنصر}}',
  }
  const translate = createTranslator({ locale: 'ar', messages, timeZone: 'Africa/Cairo' })

  it.each([
    [0, 'zero'],
    [1, 'one'],
    [2, 'two'],
    [3, 'few'],
    [10, 'few'],
    [11, 'many'],
    [99, 'many'],
    [100, 'other'],
    [102, 'other'],
  ] as const)('picks the CLDR form for %i (%s)', (count, form) => {
    const expected = {
      zero: 'لا عناصر',
      one: 'عنصر واحد',
      two: 'عنصران',
      few: `${count.toLocaleString('ar')} عناصر`,
      many: `${count.toLocaleString('ar')} عنصرًا`,
      other: `${count.toLocaleString('ar')} عنصر`,
    }[form]

    expect(translate('items', { count })).toBe(expected)
  })
})
