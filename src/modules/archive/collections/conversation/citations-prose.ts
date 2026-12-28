import { rejectCitation as reject } from './failure'

const colonLocator =
  /(?:\b(?:entr(?:y|ies)|diar(?:y|ies)|notes?|sources?|citations?|passages?|references?|originals?|bibliograph(?:y|ies)|footnotes?)\b|تدوين[هة]|يومي(?:[هة]|ات)|مدخل|مداخل|مصدر|مصادر|مقطع|مقاطع|مرجع|مراجع|هامش|هوامش|حاشي[هةت]|حواشي|بي?بليو[جغ]رافيا)\s*(?:(?:no\.?|number|id|رقم)\s*)?:/iu
const explicitLocator =
  /(?:\b(?:entry|diary|note|source|citation|passage)\b|تدوين[هة]|يومي[هة]|يوميات|مدخل|مصدر|مقطع)\s*(?:(?:no\.?|number|id|رقم)\s*)?(?:=|[-–—(]?\s*\p{N})/iu
const reservedName =
  /(?<![\p{L}_])(?:entryId|writtenAt|occurredAt|reread_original|search_originals|browse_originals)(?![\p{L}_])/iu
const citationMarkup = /[#\[\]{}【】]|^\s*>/mu

const sectionHeading =
  /(^|\n\n)#{2,3} ([A-Za-z]+(?: [A-Za-z]+)*|[ء-غف-ي]+(?: [ء-غف-ي]+)*)(?=\n\n\p{L})/gu
const englishReference =
  /\b(?:entr(?:y|ies)|diar(?:y|ies)|notes|sources?|citations?|passages?|references?|originals?|bibliograph(?:y|ies)|footnotes?|id)\b/iu
const arabicReference =
  /تدوين|بي?بليو[جغ]رافيا|(?:يومي(?:[هة]|ات)|مدخل|مداخل|مصدر|مصادر|مقطع|مقاطع|مرجع|مراجع|هامش|هوامش|حاشي[هةت]|حواشي)(?:ي|ك|ه|ها|نا|هم|كم)?(?= |$)/u
const noteLabel = /\bnote\b/iu
const referenceLabel = (text: string) => englishReference.test(text) || arabicReference.test(text)

export function telegramProse(text: string) {
  return text.replace(sectionHeading, (heading, gap: string, title: string) => {
    const reserved = referenceLabel(title) || noteLabel.test(title) || title.includes('يومي')
    return reserved ? heading : gap + title
  })
}

const structuralMarkup = /[\[\]{}【】<>]|^\s*>/mu
const addresses =
  /(?<![^\s("'“‘«])(?:https?:\/\/[^\s<>]+|[a-z0-9-][a-z0-9.,!?،؛؟)"'”’»-]*)(?=\s|$)/giu
const bareHost = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/iu
const urlStart = /^https?:\/\/(?!\S*\\)[^/?#\\@]+(?=[/?#]|$)/iu

function trimAddress(token: string) {
  let extra = token.split(')').length - token.split('(').length
  let end = token.length
  while (end > 0) {
    const last = token[end - 1]!
    if (last === ')' && extra > 0) extra--
    else if (!/[.,!?،؛؟"'”’»]/u.test(last)) break
    end--
  }
  return token.slice(0, end)
}

const urlKey = (value: string) => value.replace(urlStart, (origin) => origin.toLowerCase())

export function extractPasted(question: string) {
  const hosts = new Set<string>()
  const urls: string[] = []
  function addHost(host: string) {
    hosts.add(host)
    if (host.startsWith('www.') && host.slice(4).includes('.')) hosts.add(host.slice(4))
  }
  for (const token of question.match(addresses) ?? []) {
    const value = trimAddress(token)
    if (bareHost.test(value)) addHost(value.toLowerCase())
    if (!urlStart.test(value)) continue
    const url = URL.parse(value)
    if (!url?.hostname.includes('.') || url.hostname.includes('..')) continue
    urls.push(urlKey(value))
    addHost(url.hostname)
  }
  return { urls: urls.sort((a, b) => b.length - a.length), hosts }
}

export type Pasted = ReturnType<typeof extractPasted>

function matchesPasted(key: string, url: string) {
  if (!key.startsWith(url)) return false
  const tail = key.slice(url.length)
  return (
    /^[)"'”’»,!،؛؟]*\.?[)"'”’»,!،؛؟]*$/u.test(tail) && !(url.endsWith('/') && tail.startsWith('.'))
  )
}

function maskPasted(text: string, { urls, hosts }: Pasted) {
  if (!hosts.size) return text
  return text.replace(addresses, (token) => {
    const host = trimAddress(token)
    if (hosts.has(host.toLowerCase())) return 'site' + token.slice(host.length)
    if (!urlStart.test(token)) return token
    const key = urlKey(token)
    const match = urls.find((url) => matchesPasted(key, url))
    return match ? 'site' + token.slice(match.length) : token
  })
}

const alwaysScheme = /\b(?:https?|ftp|mailto|tg|javascript)\s*:/iu
const compactScheme = /\b(?:file|data|tel|sms):(?=\S)/iu
const domain = /[\p{L}\p{N}]\.\p{L}{2}/u
const ipv4 = /(?<![\p{L}\p{N}.])(?:\d{1,3}\.){3}\d{1,3}(?![\p{L}\p{N}.])/u
const clockTime =
  /(?<![\p{L}\p{N}:])(?:(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?|(?:[٠١]?[٠-٩]|٢[٠-٣]):[٠-٥][٠-٩](?::[٠-٥][٠-٩])?)(?![\p{L}\p{N}:])/gu
const uuid = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|\b[0-9a-f]{32}\b/iu
const entryHandle = /(?<![\p{L}\p{N}])e(?:[-–—:=#(]|\s)*\p{N}+(?![\p{L}\p{N}])/iu
const field =
  /\b(?:claims?|handles?|ids?|urls?|offsets?|pages?|lines?|anchors?|keys?|locators?|links?|e)\b|صفحة|سطر|معرف|رابط/iu
const contraction = /\bI['’]d(?= [A-Za-z])/gu
const internalApostrophe = /(?<=\p{L})['’](?=\p{L})/gu
const leadColonLabel =
  /^(?:(?:my|this|that|these|those|the|a|an|our|your)\s+)?(?:entr(?:y|ies)|diar(?:y|ies)|notes?|sources?|citations?|passages?|references?|originals?|bibliograph(?:y|ies)|footnotes?)\b/iu
const arabicColonLabel =
  /^(?:(?:هذه|هذا)\s+)?(?:ال)?(?:تدوين|يومي(?:[هة]|ات)|مدخل|مداخل|مصدر|مصادر|مقطع|مقاطع|مرجع|مراجع|هامش|هوامش|حاشي[هةت]|حواشي|بي?بليو[جغ]رافيا)/u
const attributionVerb =
  /(?:\b(?:wrote|writes|written|said|says|quoted|quotes|stated|states)\b|(?<!\p{L})(?:(?:كتب|قال|ذكر)(?:وا|[توا])?|قل(?:ت|تم|تما|تن|نا)|تقول|يقول|تكتب|يكتب)(?!\p{L}))/iu
const attributedQuote = new RegExp(
  attributionVerb.source + String.raw`(?:\s+[\p{L}\p{N}-]+){0,3}\s*[,،:]?\s*["'“‘«]`,
  'iu',
)
const reversedQuote = new RegExp(
  String.raw`["'”’»]\s*[,،.]?\s*(?:(?:you|i|he|she|they|we|it|the writer|إنت|انت|أنا|انا|هو|هي)\s+)?` +
    attributionVerb.source,
  'iu',
)

function qualifierOffset(tokens: string[], pos: number) {
  const token = tokens[pos] ?? ''
  if (!/^(?:no|number|id|رقم)$/iu.test(token)) return 0
  return token.toLowerCase() === 'no' && tokens[pos + 1] === '.' ? 2 : 1
}

function numberedLabel(tokens: string[], index: number, isRef: boolean) {
  const step = qualifierOffset(tokens, index + 1)
  const [value = '', inside = '', close = ''] = tokens.slice(index + 1 + step, index + 4 + step)
  if (/^\p{N}/u.test(value)) return true
  if (value === '(') return /^\p{N}/u.test(inside) && close === ')'
  return step > 0 && isRef && /^\p{L}/u.test(value)
}

function reservedLocator(plain: string) {
  const tokens = plain.match(/\p{L}+|\p{N}+|[:.,!?،؛؟…()]/gu) ?? []
  for (const [index, label] of tokens.entries()) {
    const isRef = referenceLabel(label) || noteLabel.test(label)
    if (!isRef && !field.test(label)) continue
    if (tokens[index + 1] === ':') return reject('locator_colon_label')
    if (numberedLabel(tokens, index, isRef)) return reject('locator_explicit_ref')
  }
}

function checkColons(text: string, plain: string) {
  if (Array.from(text).some((ch) => ch !== ':' && ch.normalize('NFKC') === ':'))
    return reject('markup_colon_spacing')
  if (!plain.includes(':') && !text.includes(':')) return
  if (/\p{Cf}|:(?! \S)/u.test(text)) return reject('markup_colon_spacing')
  for (const part of plain.split(': ').slice(0, -1)) {
    const clause = part.replace(/^.*[.!?؟؛]/u, '').trim()
    if (leadColonLabel.test(clause) || arabicColonLabel.test(clause))
      return reject('locator_colon_label')
  }
}

const numericFormats = [
  /^(?:\d{4}-\d{2}-\d{2}|[٠-٩]{4}-[٠-٩]{2}-[٠-٩]{2})$/u,
  /^\p{N}+[-–—]\p{N}+$/u,
  /^\p{N}+\.\p{N}+$/u,
  /^\p{N}+(?:[.,]\p{N}+)?[%٪]$/u,
]

function standaloneNumber(plain: string) {
  const value = plain
    .trim()
    .replace(/\.$/u, '')
    .replace(/^\((.*)\)$/u, '$1')
    .trim()
  return (
    numericFormats.some((format) => format.test(value)) || value.match(clockTime)?.[0] === value
  )
}

function checkCharacters(plain: string) {
  if (!/\p{L}/u.test(plain) && !standaloneNumber(plain)) return reject('markup_chars')
  if (/\p{L}/u.test(plain.replace(/[\p{Script=Latin}\p{Script=Arabic}]/gu, '')))
    return reject('markup_script')
  if (!/^[\p{Script=Latin}\p{Script=Arabic}\p{Zs}0-9٠-٩:.,!?،؛؟…–—\-()%٪/"'“”‘’«»]+$/u.test(plain))
    return reject('markup_chars')
}

function checkReading(plain: string, maskedText: string) {
  if (alwaysScheme.test(plain) || compactScheme.test(plain) || plain.includes('//'))
    return reject('url_scheme')
  if (domain.test(plain) || ipv4.test(plain.replace(/\.+(?=[\s,!?،؛؟)"'”’»]|$)/gu, '')))
    return reject('url_domain')
  reservedLocator(plain)
  checkCharacters(plain)
  checkColons(maskedText.replace(clockTime, 'time'), plain.replace(clockTime, 'time'))
}

function checkLocator(plain: string) {
  if (reservedName.test(plain)) return reject('locator_reserved_name')
  if (colonLocator.test(plain)) return reject('locator_colon_label')
  if (explicitLocator.test(plain) || uuid.test(plain) || entryHandle.test(plain))
    return reject('locator_explicit_ref')
}

export function prose(text: string, pasted?: Pasted) {
  if (/\p{Bidi_Control}/u.test(text)) return reject('markup_bidi')
  const maskedText = pasted ? maskPasted(text, pasted) : text
  if (pasted && structuralMarkup.test(maskedText)) return reject('markup_syntax')
  const plain = (pasted ? maskedText.replace(contraction, 'I would') : maskedText)
    .normalize('NFKC')
    .replace(/[\p{Cf}\p{M}ـ]/gu, '')
    .replace(internalApostrophe, '')
  checkLocator(plain)
  if (citationMarkup.test(plain)) return reject('markup_syntax')
  if (
    /:\s*["'“‘«]/u.test(plain) ||
    (pasted && (attributedQuote.test(plain) || reversedQuote.test(plain)))
  )
    return reject('markup_quote')
  if (pasted) checkReading(plain, maskedText)
  return text
}
