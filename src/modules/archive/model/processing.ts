export const processingPath = '/archive/worker/entry'

export type ProcessingStatus =
  | 'unknown'
  | 'complete'
  | 'excluded'
  | 'eligible'
  | 'reserved'
  | 'attempted'
  | 'held'
  | 'paused'
  | 'limit'
