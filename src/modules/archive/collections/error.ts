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

export class ConversationError extends Error {
  constructor(readonly reason: (typeof conversationReasons)[number]) {
    super(reason)
  }
}
