export class ArchiveToolError extends Error {
  constructor(
    readonly code: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code)
    this.name = 'ArchiveToolError'
  }
}

export const conversationReasons = ['access', 'restart', 'limit', 'timeout', 'length'] as const

const conversationDetails = new Set(['draft_length', 'rendered_length'])

export class ConversationError extends Error {
  readonly detail?: string

  constructor(
    readonly reason: (typeof conversationReasons)[number],
    detail?: string,
  ) {
    super(reason)
    if (detail !== undefined) this.detail = conversationDetails.has(detail) ? detail : 'unknown'
  }
}
