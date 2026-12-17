import { foldAlef, normalizeArabicSearch, normalizeDigits, stripArabicMarks } from './arabic-search'
import { terminalId } from './terminal-id'

export type MatcherPerson = {
  id: number | string
  name: string
  aliases: string[]
  mergedInto: number | string | null
}

/** The canonical person and the original owner of the name (0) or alias (1-based). */
export type MatchHit = { personId: number | string; ownerId: number | string; form: number }

export type FormInfo = MatchHit & {
  tokens: number
  script: 'arabic' | 'latin' | 'mixed'
  excluded?: 'tooShort' | 'blocklisted' | 'ambiguous'
}

export type PeopleMatcher = {
  forms: readonly FormInfo[]
  /** Conservative plain-text hits, left to right, longest form first, non-overlapping. */
  matchText: (text: string) => MatchHit[]
}

const AMBIGUOUS_ARABIC =
  'علي على حسن أمل نور دكتور دكتورة د أستاذ أستاذة مستر ميس ماما بابا أمي أبويا أبي أم أب أبو أخويا أخي أختي أخت أخ خالي خالتي خال خالة عمي عمتي عم عمة عمو طنط تيتا جدو جدي جدتي ستي صاحبي صاحبتي حبيبي حبيبتي حبيب حبيبة كريم جميل جميلة سعيد سعيدة هدى منى أمير أميرة سلام صباح فرح إيمان رحمة هبة وفاء أمان عادل صابر شريف سامي وليد حكيم رجاء نجاة ورد وردة شمس قمر بحر سما سماء حياة دنيا ملك الله يا ده دي'
const AMBIGUOUS_ENGLISH =
  'mom mum mother dad father mama papa baba doc doctor dr sir madam miss mister mr mrs ms teacher boss uncle aunt auntie bro brother sis sister baby babe honey dear darling love hope grace joy faith will may june april august art bill mark rose dawn sunny summer max ray'

const AMBIGUOUS_WORDS = new Set(
  `${AMBIGUOUS_ARABIC} ${AMBIGUOUS_ENGLISH}`.split(/\s+/u).map(normalizeArabicSearch),
)

const proclitics = ['و', 'ف', 'ب', 'ل', 'ك', 'وب', 'ول', 'وك', 'فب', 'فل', 'فك']
const invisibleMarks = /[؜​-‏‪-‮⁦-⁩﻿]/gu
const minLetters = 4

const tokenize = (text: string) =>
  [
    ...text
      .normalize('NFKC')
      .replace(invisibleMarks, '')
      .matchAll(/([\p{L}\p{M}\p{N}]+)([^\p{L}\p{M}\p{N}]*)/gu),
  ].map(([, word, gap]) => {
    const surface = word!
    return {
      key: normalizeDigits(foldAlef(stripArabicMarks(surface))).toLowerCase(),
      folded: normalizeArabicSearch(surface),
      capitalized: /^\p{Lu}/u.test(surface),
      terminal: /[\p{Sentence_Terminal}…\r\n\u2028\u2029]/u.test(gap!),
      initial: /^\p{L}$/u.test(surface) && /^\.[\p{Zs}\t]*$/u.test(gap!),
    }
  })

type Token = ReturnType<typeof tokenize>[number]

const scriptOf = (text: string) => {
  const arabic = /\p{Script=Arabic}/u.test(text)
  const latin = /\p{Script=Latin}/u.test(text)
  if (arabic && latin) return 'mixed'
  return arabic ? 'arabic' : 'latin'
}

type Form = FormInfo & { tokenList: Token[]; sequence: string }

const letters = (key: string) => [...key].length

const isBlocklisted = (tokens: Token[]) => tokens.every(({ folded }) => AMBIGUOUS_WORDS.has(folded))

const buildForms = (people: MatcherPerson[]) => {
  const mergedInto = new Map(people.map((person) => [person.id, person.mergedInto]))
  const forms: Form[] = people.flatMap((person) =>
    [person.name, ...person.aliases].flatMap((surface, form) => {
      const tokenList = tokenize(surface)
      if (tokenList.length === 0) return []
      return {
        ownerId: person.id,
        personId: terminalId(mergedInto, person.id),
        form,
        tokens: tokenList.length,
        script: scriptOf(surface),
        tokenList,
        sequence: tokenList.map(({ key }) => key).join(' '),
      } satisfies Form
    }),
  )
  const owners = new Map<string, Set<number | string>>()
  const tokenOwners = new Map<string, Set<number | string>>()
  const add = (map: Map<string, Set<number | string>>, key: string, id: number | string) =>
    map.set(key, (map.get(key) ?? new Set()).add(id))
  for (const form of forms) {
    add(owners, form.sequence, form.personId)
    if (form.tokens > 1) for (const { key } of form.tokenList) add(tokenOwners, key, form.personId)
  }
  const isAmbiguous = (form: Form) =>
    (owners.get(form.sequence)?.size ?? 0) > 1 ||
    (form.tokens === 1 &&
      [...(tokenOwners.get(form.sequence) ?? [])].some((id) => id !== form.personId))
  const excludedReason = (form: Form) => {
    if (isBlocklisted(form.tokenList)) return 'blocklisted' as const
    if (form.tokens === 1 && letters(form.sequence) < minLetters) return 'tooShort' as const
    return isAmbiguous(form) ? ('ambiguous' as const) : undefined
  }
  return forms.map((form) => ({ ...form, excluded: excludedReason(form) }))
}

const startsWithKeys = (tokens: Token[], at: number, form: Form, first: string) =>
  form.tokenList.every(({ key, initial }, offset) => {
    const token = tokens[at + offset]
    if (!token || (offset === 0 ? first : token.key) !== key) return false
    return offset === form.tokens - 1 || !token.terminal || (initial && token.initial)
  })

/**
 * Matcher over people's names and aliases for plain text, built to prefer a miss over a wrong person.
 * A form is used only when it is not a common word, is at least 4 letters when it is one token, and names one person.
 * Latin single tokens must be capitalized, Arabic names may carry one proclitic (و ف ب ل ك) but never the article ال, and ى/ي and ة/ه stay distinct.
 */
export const buildPeopleMatcher = (people: MatcherPerson[]) => {
  const all = buildForms(people)
  const byFirst = new Map<string, Form[]>()
  for (const form of all) {
    if (form.excluded && form.excluded !== 'ambiguous') continue
    const first = form.tokenList[0]?.key ?? ''
    byFirst.set(first, [...(byFirst.get(first) ?? []), form])
  }
  const wholeWordKeys = new Set(
    all.filter(({ tokens }) => tokens === 1).map(({ sequence }) => sequence),
  )
  const candidates = (tokens: Token[], at: number) => {
    const token = tokens[at]!
    const direct = (byFirst.get(token.key) ?? [])
      .filter((form) => form.tokens > 1 || form.script !== 'latin' || token.capitalized)
      .filter((form) => startsWithKeys(tokens, at, form, token.key))
    const clitic = proclitics.flatMap((prefix) => {
      if (!token.key.startsWith(prefix)) return []
      const rest = token.key.slice(prefix.length)
      if (AMBIGUOUS_WORDS.has(token.folded) || wholeWordKeys.has(token.key)) return []
      return (byFirst.get(rest) ?? []).filter(
        (form) =>
          form.script === 'arabic' &&
          letters(form.tokenList[0]!.key) >= minLetters &&
          startsWithKeys(tokens, at, form, rest),
      )
    })
    return [...direct, ...clitic].sort((a, b) => b.tokens - a.tokens)
  }
  const matchText = (text: string) => {
    const tokens = tokenize(text)
    const hits: MatchHit[] = []
    for (let at = 0; at < tokens.length;) {
      const [found, ...others] = candidates(tokens, at)
      if (
        found &&
        !found.excluded &&
        !others.some(
          (other) =>
            other.tokens === found.tokens &&
            (other.excluded !== undefined || other.personId !== found.personId),
        )
      ) {
        hits.push({ personId: found.personId, ownerId: found.ownerId, form: found.form })
      }
      at += found?.tokens ?? 1
    }
    return hits
  }
  return {
    forms: all.map(({ personId, ownerId, form, tokens, script, excluded }) => ({
      personId,
      ownerId,
      form,
      tokens,
      script,
      ...(excluded ? { excluded } : {}),
    })),
    matchText,
  } satisfies PeopleMatcher
}
