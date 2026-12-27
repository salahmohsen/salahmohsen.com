import { enrichWideEvent, safeErrorName } from '@/core/server/evlog'
import { defineTool } from '@payloadcms/plugin-mcp'
import { isolateObjectProperty, ValidationError, type PayloadRequest } from 'payload'
import type { z } from 'zod'
import { isArchiveAgent } from '@/core/server/access'
import { ArchiveToolError } from '../error'
import { VoyageError } from '../providers/voyage'

type ToolAnnotations = NonNullable<Parameters<typeof defineTool>[0]['annotations']>

const archiveToolErrorCodes = new Set<string>([
  'attribution-changed',
  'claim-edited',
  'connection-already-reviewed-or-proposed',
  'entry-not-found',
  'expired',
  'fingerprint-mismatch',
  'grant_ended',
  'invalid-batch',
  'no_invitation',
  'read_original_first',
  'seed-already-has-questions',
  'seed-not-found',
  'seed-not-incubating',
  'stale',
  'unavailable',
  'unknown-references',
  'validation-failed',
])

function errorFields(error: unknown) {
  if (error instanceof ArchiveToolError) {
    const { code } = error
    const errorCode = archiveToolErrorCodes.has(code) ? code : 'archive_tool_error'
    return { errorCode }
  }
  if (error instanceof VoyageError) {
    const errorCode =
      error.code === 'not-configured' ? 'embedding-not-configured' : 'embedding-failed'
    return {
      errorCode,
      ...(typeof error.status === 'number' && Number.isInteger(error.status)
        ? { upstreamStatus: error.status }
        : {}),
    }
  }
  if (error instanceof ValidationError)
    return { errorCode: 'validation-failed', validationErrors: error.data.errors.length }
  return { errorCode: 'internal-error', errorType: safeErrorName(error) }
}

const failureOf = (error: unknown) => {
  if (error instanceof ArchiveToolError) return { error: error.code, ...error.details }
  if (error instanceof VoyageError) {
    if (error.code === 'not-configured') return { error: 'embedding-not-configured' }
    return { error: 'embedding-failed', reason: error.code, status: error.status }
  }
  if (error instanceof ValidationError) {
    return {
      error: 'validation-failed',
      errors: error.data.errors.map(({ path, message }) => ({ path, message })),
    }
  }
  return { error: 'internal-error' }
}

const respond = (data: Record<string, unknown>, isError?: true) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(data) }],
  structuredContent: data,
  ...(isError && { isError }),
})

/** Defines an archive MCP tool whose `run(input, req)` result is returned as JSON text plus `structuredContent`. */
export const archiveTool = <TSchema extends z.ZodObject>(
  definition: {
    description: string
    input: TSchema
    annotations?: ToolAnnotations
    visible?: (req: PayloadRequest) => Promise<boolean>
  },
  run: (input: z.output<TSchema>, req: PayloadRequest) => Promise<Record<string, unknown>>,
  authority: 'archive' | 'invited' = 'archive',
) => {
  const allowed = (req: PayloadRequest) =>
    authority === 'archive'
      ? isArchiveAgent(req)
      : req.user?.collection === 'agents' && req.user.scopedReader === true
  const { visible, ...tool } = definition
  return defineTool({
    ...tool,
    access: ({ req }) => allowed(req) && (visible?.(req) ?? true),
  }).handler(async ({ input, req }) => {
    const start = performance.now()
    const durationMs = () => Math.round(performance.now() - start)
    try {
      if (!allowed(req)) throw new ArchiveToolError('unavailable')
      const result = respond(
        await run(input as z.output<TSchema>, isolateObjectProperty(req, 'transactionID')),
      )
      enrichWideEvent({ mcp: { authority, outcome: 'ok', durationMs: durationMs() } })
      return result
    } catch (error) {
      enrichWideEvent({
        mcp: { authority, outcome: 'error', durationMs: durationMs(), ...errorFields(error) },
      })
      return respond(failureOf(error), true)
    }
  })
}
