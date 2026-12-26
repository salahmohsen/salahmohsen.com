import { BlockList, isIP } from 'node:net'
import {
  webLimit,
  webStopped,
  type WebAccessProvider,
  type WebResult,
} from '../../model/web-access'

const blocked = new BlockList()
for (const range of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/3',
]) {
  const [ip, bits] = range.split('/')
  blocked.addSubnet(ip!, Number(bits))
}
const reservedV6 = new BlockList()
reservedV6.addSubnet('2001::', 23, 'ipv6')
reservedV6.addSubnet('2001:db8::', 32, 'ipv6')
reservedV6.addSubnet('2002::', 16, 'ipv6')
const internal =
  /(?:^|\.)(?:localhost|local|internal|lan|home|arpa|ts\.net|salahmohsen\.com|localdomain|onion|nip\.io|sslip\.io)$/iu

export function publicAddress(address: string) {
  if (isIP(address) === 4) return !blocked.check(address)
  return (
    isIP(address) === 6 && /^[23][\da-f]{3}:/iu.test(address) && !reservedV6.check(address, 'ipv6')
  )
}

export function publicHost(value: string) {
  if (!/^https?:\/\/[^\\/\s@?#]+(?:[/?#]|$)/iu.test(value) || /[\s\\\p{C}]/u.test(value)) return
  const url = URL.parse(value)
  if (!url || url.username || url.password || url.port) return
  const host = url.hostname.replace(/\.$/u, '').replace(/^\[|\]$/gu, '')
  if (isIP(host)) return publicAddress(host) ? host : undefined
  if (!host.includes('.') || internal.test(host) || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/iu.test(host))
    return
  return host
}

const links = /(?<![\p{L}\p{N}:/@=])https?:\/\/[^\s<>"'«»]+/giu
const topic = /^[\p{L}\p{M}\p{N} -]{1,200}$/u
const forbidden =
  /\p{N}{5}|\b(?:diary|password|secret|email|phone|address|token|my|mine)\b|يوميات|عنواني|تليفوني|كلمة السر/iu

function publicTopic(query: string, prompt: string) {
  if (query.length > 200 || !topic.test(query) || forbidden.test(query) || !/\p{L}/u.test(query))
    return false
  const words = (value: string) =>
    ' ' + value.toLowerCase().replace(/[^\p{L}\p{M}\p{N}-]+/gu, ' ') + ' '
  return words(
    prompt.replace(/\S+/gu, (token) => (token.includes('@') || token.includes('://') ? '' : token)),
  ).includes(words(query))
}

type Transport = (
  body: { url: string } | { query: string },
  signal: AbortSignal,
) => Promise<WebResult>

function outcome(result: WebResult) {
  if ('content' in result) return 'ok'
  switch (result.reason) {
    case 'credits_exhausted':
      return 'http_402'
    case 'rate_limited':
      return 'http_429'
    case 'timeout':
      return 'timeout'
    case 'blocked':
    case 'budget':
      return 'blocked'
    case 'unavailable':
      return 'error'
  }
}

export function guardedTurn(send: Transport) {
  const turn: WebAccessProvider['turn'] = (prompt, grant, signal) => {
    const pasted = new Set(
      (prompt.match(links) ?? [])
        .map((url) => url.replace(/[.,!?،؛؟)]+$/gu, ''))
        .filter(publicHost),
    )
    let stop: WebResult | undefined
    function limited(
      name: 'read_pasted_url' | 'search_web',
      action: (input: string) => Parameters<Transport>[0] | undefined,
    ) {
      let remaining = webLimit
      const run: (input: string) => Promise<WebResult> = async (input) => {
        if (stop) return stop
        const body = action(input)
        if (!body) return { reason: 'blocked' }
        if (!remaining) return { reason: 'budget' }
        remaining--
        const result = await send(body, signal)
        if (webStopped(result)) stop = result
        return result
      }
      return async (input: string) => {
        const start = performance.now()
        const result = await run(input)
        const durationMs = Math.round(performance.now() - start)
        console.info(
          `[archive-web] action=${name} outcome=${outcome(result)} durationMs=${durationMs}`,
        )
        return result
      }
    }
    return {
      readPastedUrl:
        grant.links && pasted.size
          ? limited('read_pasted_url', (url) => (pasted.has(url) ? { url } : undefined))
          : undefined,
      searchWeb: grant.search
        ? limited('search_web', (query) => (publicTopic(query, prompt) ? { query } : undefined))
        : undefined,
    }
  }
  return turn
}
