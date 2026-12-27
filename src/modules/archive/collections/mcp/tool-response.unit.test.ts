import { ValidationError } from 'payload'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { captureRequests } from '../../../../../test/evlog.test-utils'
import { ArchiveToolError } from '../error'
import { VoyageError } from '../providers/voyage'
import { archiveTool } from './tool-response'

const secret = 'private https://example.invalid/?token=marker'
const fields = [{ path: secret, message: secret }]
const unknown = Object.assign(new Error(secret), { name: 'PrivateClass' })
const privateCodes = ['550e8400-e29b-41d4-a716-446655440000', '9876543210', 'private_owner_alias']

it.each([
  [undefined, {}, { value: secret }],
  [unknown, { errorCode: 'internal-error', errorType: 'Error' }, { error: 'internal-error' }],
  [
    new TypeError(secret),
    { errorCode: 'internal-error', errorType: 'TypeError' },
    { error: 'internal-error' },
  ],
  [
    new ArchiveToolError('entry-not-found', { value: secret }),
    { errorCode: 'entry-not-found' },
    { error: 'entry-not-found', value: secret },
  ],
  ...[secret, ...privateCodes].map(
    (code) =>
      [new ArchiveToolError(code), { errorCode: 'archive_tool_error' }, { error: code }] as const,
  ),
  [
    new VoyageError('not-configured', secret),
    { errorCode: 'embedding-not-configured' },
    { error: 'embedding-not-configured' },
  ],
  [
    new VoyageError('request-failed', secret, 503),
    { errorCode: 'embedding-failed', upstreamStatus: 503 },
    { error: 'embedding-failed', reason: 'request-failed', status: 503 },
  ],
  [
    new ValidationError({ errors: fields }),
    { errorCode: 'validation-failed', validationErrors: 1 },
    { error: 'validation-failed', errors: fields },
  ],
] as const)(
  'logs only MCP diagnostics and preserves the response %#',
  async (failure, diagnostics, data) => {
    const { handle, events } = captureRequests()
    const tool = archiveTool({ description: 'Synthetic', input: z.object({}) }, async () => {
      if (failure) throw failure
      return { value: secret }
    })
    const args = {
      input: {},
      req: { user: { collection: 'agents', scopedReader: false } },
    } as Parameters<typeof tool.handler>[0]
    await handle(new Request('http://localhost/api/mcp'), async () => {
      const result = await tool.handler(args)
      expect(result).toEqual({
        structuredContent: data,
        content: [{ type: 'text', text: JSON.stringify(data) }],
        ...(failure ? { isError: true } : {}),
      })
      return new Response(null)
    })
    expect(events).toHaveLength(1)
    expect(events[0]?.mcp).toStrictEqual({
      authority: 'archive',
      outcome: failure ? 'error' : 'ok',
      durationMs: expect.any(Number),
      ...diagnostics,
    })
    const json = JSON.stringify(events)
    expect(json).not.toMatch(/private|https?:|token|marker/iu)
    for (const code of privateCodes) expect(json).not.toContain(code)
  },
)
