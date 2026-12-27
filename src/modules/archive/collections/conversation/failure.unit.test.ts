import { expect, it, onTestFinished, vi } from 'vitest'
import { readReply } from './dialogue'
import { BrokerError, observed, withhold } from './failure'

const secret = 'synthetic private question https://private.invalid/secret'
const abort = new DOMException(secret, 'AbortError')
const timeout = new DOMException(secret, 'TimeoutError')
const timedAbort = Object.assign(new Error(secret, { cause: timeout }), { name: 'AbortError' })

function expectWarning() {
  const warnings = vi.spyOn(console, 'warn')
  onTestFinished(() => warnings.mockRestore())
  return (fields: string) => {
    const pattern = new RegExp(
      '^\\[archive-conversation\\] unavailable ' + fields + ' channel=dashboard durationMs=\\d+$',
    )
    expect(warnings.mock.calls).toEqual([[expect.stringMatching(pattern)]])
  }
}

it.each([
  [new BrokerError('upstream_http_5xx'), 1, 'provider_error detail=upstream_http_5xx'],
  [new BrokerError('broker_http_502'), 2, 'provider_error detail=broker_http_502'],
  [new BrokerError(secret), 1, 'provider_error detail=unknown'],
  [new Error(secret), 2, 'provider_error detail=unknown'],
  [timeout, 1, 'provider_error detail=broker_timeout'],
  [timedAbort, 2, 'provider_error detail=broker_timeout'],
  [abort, 1, 'provider_abort'],
  [abort, 2, 'provider_abort'],
  [undefined, 2, 'provider_error detail=decision_schema'],
] as const)(
  'logs only the provider classification and failing step %#',
  async (error, step, fields) => {
    const check = expectWarning()
    const run = observed('dashboard', readReply)
    await expect(
      run({
        messages: [{ role: 'user', text: secret }],
        question: secret,
        scope: 'writing',
        start: Date.now(),
        multipart: false,
        check: async () => ({
          version: 'synthetic',
          scope: 'writing',
          rows: new Map(),
          web: { links: false, search: false },
          stillAuthorized: async () => true,
        }),
        infer: async ({ steps }) => {
          if (steps.length + 1 < step) return { call: 'a', name: 'browse_originals', input: {} }
          if (error) throw error
          return { answer: '' }
        },
      }),
    ).rejects.toThrow('Unverified citation')
    check(`reason=${fields} step=${step}`)
  },
)

it('keeps non-provider rejections free of provider metadata', async () => {
  const check = expectWarning()
  const run = observed('dashboard', async () => withhold('anchor_missing'))
  await expect(run()).rejects.toThrow('Unverified citation')
  check('reason=anchor_missing')
})

it('filters untrusted detail and invalid step numbers before logging', async () => {
  const check = expectWarning()
  const run = observed('dashboard', async () =>
    withhold('provider_error', { detail: secret, step: -1 }),
  )
  await expect(run()).rejects.toThrow('Unverified citation')
  check('reason=provider_error detail=unknown')
})
