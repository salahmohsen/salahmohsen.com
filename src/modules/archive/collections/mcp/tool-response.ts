import { defineTool } from '@payloadcms/plugin-mcp'
import { isolateObjectProperty, ValidationError, type PayloadRequest } from 'payload'
import type { z } from 'zod'
import { isArchiveAgent } from '@/core/server/access'

import { VoyageError } from './voyage'

type ToolAnnotations = NonNullable<Parameters<typeof defineTool>[0]['annotations']>

/** An expected failure the agent can act on; becomes `{ isError: true }` with `{ error: code, ...details }` as JSON text. */
export class ArchiveToolError extends Error {
  constructor(
    readonly code: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code)
    this.name = 'ArchiveToolError'
  }
}

const failureOf = (error: unknown, req: PayloadRequest) => {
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
  req.payload.logger.error({
    errorType: error instanceof Error ? error.name : 'unknown',
    msg: 'archive MCP tool failed',
  })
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
    try {
      if (!allowed(req)) throw new ArchiveToolError('unavailable')
      return respond(
        await run(input as z.output<TSchema>, isolateObjectProperty(req, 'transactionID')),
      )
    } catch (error) {
      return respond(failureOf(error, req), true)
    }
  })
}
