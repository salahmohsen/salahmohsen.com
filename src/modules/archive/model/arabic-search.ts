const diacritics = /[ؐ-ًؚ-ٰٟۖ-ۭ]/gu
const invisible = /[ـ​-‏‪-‮⁦-⁩﻿]/gu
const alefs = /[أإآٱ]/gu
const foldable = /[أإآٱىةؤئ]/gu
const easternDigits = /[٠-٩۰-۹]/gu
const folds: Record<string, string> = {
  أ: 'ا',
  إ: 'ا',
  آ: 'ا',
  ٱ: 'ا',
  ى: 'ي',
  ة: 'ه',
  ؤ: 'و',
  ئ: 'ي',
}
const asciiDigit = (digit: string) => String.fromCharCode(48 + ((digit.codePointAt(0) ?? 0) & 0xf))

/** Arabic-Indic and Eastern Arabic-Indic digits as ASCII. */
export const normalizeDigits = (text: string) => text.replace(easternDigits, asciiDigit)

/** NFKC text without Arabic diacritics, tatweel and invisible or bidi marks. */
export const stripArabicMarks = (text: string) =>
  text.normalize('NFKC').replace(diacritics, '').replace(invisible, '').normalize('NFKC')

/** Text with every alef variant written as a bare alef. */
export const foldAlef = (text: string) => text.replace(alefs, 'ا')

/** Search form of Arabic or English text, used identically when claims are written and queried. Idempotent. */
export const normalizeArabicSearch = (text: string) =>
  normalizeDigits(stripArabicMarks(text))
    .replace(foldable, (letter) => folds[letter] ?? letter)
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim()

/** Distinct search tokens of `text` (letter or digit runs of 2+ code points), first 12. */
export const searchTokens = (text: string) =>
  [
    ...new Set(
      normalizeArabicSearch(text)
        .split(/[^\p{L}\p{N}]+/u)
        .filter((token) => [...token].length >= 2),
    ),
  ].slice(0, 12)
