import { describe, expect, it } from 'vitest'

import { normalizeArabicSearch, searchTokens } from './arabic-search'

const measured: Array<[string, string]> = [
  ['ﻻ', 'لا'],
  ['أُطْرُدْ', 'اطرد'],
  ['إتطرد', 'اتطرد'],
  ['آخر', 'اخر'],
  ['مدرسة', 'مدرسه'],
  ['مستشفى', 'مستشفي'],
  ['مسؤول', 'مسوول'],
  ['سائل', 'سايل'],
  ['الـــطرد', 'الطرد'],
  ['‏طرد‏', 'طرد'],
  ['٢٠٢٤', '2024'],
  ['۱۴۰۳', '1403'],
  ['Fired FROM  work', 'fired from work'],
  ['ﷲ', 'الله'],
  ['اللّٰه', 'الله'],
  ['ٱلرحمن', 'الرحمن'],
  ['قرأ  ب', 'قرا ب'],
  ['آ', 'ا'],
]

describe('normalizeArabicSearch', () => {
  it.each(measured)('%s becomes %s', (input, expected) => {
    expect(normalizeArabicSearch(input)).toBe(expected)
  })

  it.each(measured)('is idempotent on %s', (input) => {
    const once = normalizeArabicSearch(input)
    expect(normalizeArabicSearch(once)).toBe(once)
  })

  it('composes accents separated by an invisible character on the first call', () => {
    const input = 'cafe\u200B\u0301'
    const once = normalizeArabicSearch(input)
    expect(once).toBe('caf\u00E9')
    expect(normalizeArabicSearch(once)).toBe(once)
    expect(searchTokens(input)).toEqual(searchTokens(once))
  })

  it('composes decomposed alef-madda before folding', () => {
    expect(normalizeArabicSearch('آخر')).toBe('اخر')
  })
})

describe('searchTokens', () => {
  it('keeps letter and digit runs of two or more characters', () => {
    expect(searchTokens('طرد، الشغل! ط x')).toEqual(['طرد', 'الشغل'])
  })

  it('dedupes after normalization and caps at 12', () => {
    expect(searchTokens('أطرد اطرد')).toEqual(['اطرد'])
    const many = Array.from({ length: 20 }, (_, index) => `word${index}`).join(' ')
    expect(searchTokens(many)).toHaveLength(12)
  })

  it('never yields a token with LIKE metacharacters', () => {
    expect(searchTokens('%_ \\ ؟ 50% a_b')).toEqual(['50'])
    for (const token of searchTokens('x%y _z\\ w% ab_cd')) {
      expect(token).not.toMatch(/[%_\\]/u)
    }
  })
})
