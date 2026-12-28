import { expect, it } from 'vitest'
import { inference } from './dialogue'
import { WebActions } from './web'
import { Citations } from './citations'

it('drops oversized untrusted frames without truncating archive evidence or releasing unseen web prose', async () => {
  const web = new WebActions({ searchWeb: async () => ({ content: 'س'.repeat(12000) }) })
  await web.handle(JSON.stringify({ search_web: 'research' }), false)
  const messages = [{ role: 'user' as const, text: 'research' }]
  const step = { call: 'example', name: 'browse_originals', input: {}, result: 'a'.repeat(880000) }
  const frame = inference(messages, [step], 'writing', { time: 'clock', web })
  expect(Buffer.byteLength(JSON.stringify(frame))).toBeLessThanOrEqual(900000)
  expect(frame.messages).toEqual(messages)
  expect(frame.steps[0]).toEqual(step)
  const release = () =>
    new Citations(false, web).release('{"external":"Three gardens."}', new Map(), true, 'research')
  expect(release).toThrow()
})

it('cannot use a web-supplied handle as an archive citation', async () => {
  const handle = crypto.randomUUID()
  const web = new WebActions({ readPastedUrl: async () => ({ content: handle }) })
  await web.handle(JSON.stringify({ read_pasted_url: 'https://example.org' }), false)
  const frame = inference([{ role: 'user', text: 'read' }], [], 'writing', { time: 'clock', web })
  expect(frame.messages.at(-1)?.text).toContain(handle)
  const draft = JSON.stringify({
    external: 'Public facts.',
    claims: [{ text: 'The garden grew.', sources: [{ handle, anchor: 'garden' }] }],
  })
  expect(() => new Citations(false, web).release(draft, new Map(), true, 'read')).toThrow()
})
