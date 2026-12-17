import { describe, expect, it } from 'vitest'

import { buildPeopleMatcher, type MatcherPerson } from './people-matcher'

const person = (
  id: number,
  name: string,
  aliases: string[] = [],
  mergedInto: number | null = null,
) => ({ id, name, aliases, mergedInto }) satisfies MatcherPerson

const roster = [
  person(1, 'سارة النجار'),
  person(2, 'Mina Halim', ['Mina H', 'Mina']),
  person(3, 'ليلى مراد'),
  person(4, 'Nadia Karim'),
  person(5, 'Tarek Hossam', ['T.H.']),
  person(6, 'سليم', ['T.H.']),
  person(7, 'زغم النجار'),
]

const ids = (text: string, people = roster) =>
  buildPeopleMatcher(people)
    .matchText(text)
    .map(({ personId }) => personId)

describe('buildPeopleMatcher', () => {
  it('matches alef, diacritic and tatweel variants of a name', () => {
    expect(ids('قابلت سارة ٱلنجار أمس')).toEqual([1])
    expect(ids('قابلت سارة النَّجَّار')).toEqual([1])
    expect(ids('قابلت سارة النجـــار')).toEqual([1])
  })

  it('keeps ى/ي and ة/ه distinct', () => {
    expect(ids('ليلى مراد')).toEqual([3])
    expect(ids('ليلي مراد')).toEqual([])
    expect(ids('سارة النجار')).toEqual([1])
    expect(ids('ساره النجار')).toEqual([])
  })

  it('accepts one proclitic on a name of 4 letters or more but never the article', () => {
    expect(ids('ذهبت الى سليم')).toEqual([6])
    const solo = [person(6, 'سليم')]
    expect(ids('وسليم', solo)).toEqual([6])
    expect(ids('لسليم', solo)).toEqual([6])
    expect(ids('بسليم', solo)).toEqual([6])
    expect(ids('فسليم', solo)).toEqual([6])
    expect(ids('كسليم', solo)).toEqual([6])
    expect(ids('السليم', solo)).toEqual([])
    expect(ids('والسليم', solo)).toEqual([])
    expect(ids('بالسليم', solo)).toEqual([])
    expect(ids('للسليم', solo)).toEqual([])
  })

  it('does not strip ambiguous whole words or choose among tied prefix interpretations', () => {
    const solo = person(1, 'سليم')
    expect(ids('وسليم', [solo, person(2, 'وسليم'), person(3, 'وسليم')])).toEqual([])
    const tied = [solo, person(2, 'بسليم')]
    expect(ids('وبسليم', tied)).toEqual([])
    expect(ids('وبسليم', tied.reverse())).toEqual([])
    expect(ids('وبسليم', [solo, person(2, 'بسليم', [], 1)])).toEqual([1])
  })

  it.each([
    ['وسليم النجار', 'وسليم النجار'],
    ['وبسليم النجار', 'بسليم النجار'],
    ['وبسليم', 'بسليم'],
  ])('keeps ambiguous interpretations of %s through prefix selection', (text, ambiguous) => {
    const unique = person(1, text.includes(' ') ? 'سليم النجار' : 'سليم')
    const people = [unique, person(2, ambiguous), person(3, ambiguous)]
    expect(ids(text, people)).toEqual([])
    expect(ids(text, people.reverse())).toEqual([])
    expect(ids(text, [unique])).toEqual([1])
  })

  it('refuses a proclitic on a first token under 4 letters', () => {
    expect(ids('زغم النجار')).toEqual([7])
    expect(ids('وزغم النجار')).toEqual([])
  })

  it('never matches blocklisted words', () => {
    const common = ['علي', 'على', 'حسن', 'أمل', 'نور', 'دكتور'].map((name, at) =>
      person(at + 10, name),
    )
    expect(ids('علي على حسن أمل نور دكتور', common)).toEqual([])
    const english = [person(30, 'Hope', ['Hope'])]
    const matcher = buildPeopleMatcher(english)
    expect(matcher.matchText('I hope Hope came')).toEqual([])
    expect(matcher.forms.every(({ excluded }) => excluded === 'blocklisted')).toBe(true)
  })

  it('matches a Latin single token only when capitalized', () => {
    expect(ids('mina came by')).toEqual([])
    expect(ids('Mina came by')).toEqual([2])
    expect(ids('came by with Mina H')).toEqual([2])
  })

  it('prefers the longest form over a single-token alias', () => {
    const matcher = buildPeopleMatcher(roster)
    expect(matcher.matchText('Mina Halim and Mina')).toEqual([
      { personId: 2, ownerId: 2, form: 0 },
      { personId: 2, ownerId: 2, form: 2 },
    ])
  })

  it('excludes forms shared by two people and first names shared with another full name', () => {
    expect(ids('T.H. arrived')).toEqual([])
    const matcher = buildPeopleMatcher(roster)
    const shared = matcher.forms.filter(({ excluded }) => excluded === 'ambiguous')
    expect(shared.map(({ personId, form }) => [personId, form])).toEqual([
      [5, 1],
      [6, 1],
    ])
    const firstName = [person(40, 'Nadia Karim'), person(41, 'Karim')]
    expect(ids('Karim', firstName)).toEqual([])
  })

  it('reports too short forms', () => {
    const matcher = buildPeopleMatcher([person(50, 'زغم')])
    expect(matcher.forms.map(({ excluded }) => excluded)).toEqual(['tooShort'])
  })

  it('redirects merged people to the terminal id and survives a cycle', () => {
    const merged = [
      person(60, 'Tarek Hossam', [], 61),
      person(61, 'سارة النجار', [], 62),
      person(62, 'Nadia Karim'),
    ]
    expect(ids('Tarek Hossam', merged)).toEqual([62])
    const cycle = [person(70, 'Tarek Hossam', [], 71), person(71, 'Nadia Karim', [], 70)]
    expect(ids('Tarek Hossam', cycle)).toHaveLength(1)
  })

  it('keeps multi-word names inside a sentence and paragraph', () => {
    expect(ids('I met Nadia. Karim arrived later.')).toEqual([])
    expect(ids('Nadia\n\nKarim')).toEqual([])
    expect(ids('وسارة؟ النجار')).toEqual([])
    expect(ids('Nadia‑Karim')).toEqual([4])
  })

  it('lets a registered dotted initial compete before choosing a shorter name', () => {
    const people = [person(1, 'Nadia K'), person(2, 'Nadia K. Karim')]
    expect(ids('I met Nadia K. Karim.', people)).toEqual([2])
    expect(ids('Nadia K. Karim', [...people, person(3, 'Nadia K. Karim')])).toEqual([])
    expect(ids('Nadia K.\nKarim', people)).toEqual([1])
    expect(ids('Nadia K... Karim', people)).toEqual([1])
    expect(ids('Nadia K. Karim', [person(4, 'Nadia K Karim')])).toEqual([])
  })

  it('splits tokens at hyphens, ZWNJ and punctuation but not inside words', () => {
    expect(ids('Nadia-Karim')).toEqual([4])
    expect(ids('Nadia\u200CKarim')).toEqual([])
    expect(ids('سا\u200Cرة النجار')).toEqual([1])
    expect(ids('(Nadia Karim),')).toEqual([4])
    expect(ids('Nadiakarim')).toEqual([])
  })
})
