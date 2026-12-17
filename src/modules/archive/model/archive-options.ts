export const languages = ['ar-eg', 'ar-msa', 'en', 'mixed'] as const
export const claimKinds = ['claim', 'observation', 'question'] as const
export const voiceTypes = ['self', 'source', 'external-person'] as const
export const stances = ['assert', 'lean', 'hunch', 'reject'] as const
export const connectionTypes = ['supports', 'tension', 'evolves-from', 'recurs', 'answers'] as const
export const datePrecisions = ['exact', 'month', 'year', 'circa', 'undated'] as const
export const seedTypes = ['convergence', 'tension', 'arc', 'recurrence'] as const
export const seedStatuses = ['incubating', 'ready', 'in-progress', 'published', 'compost'] as const
export const entryKinds = [
  'diary',
  'reflection',
  'dream',
  'poem',
  'correspondence',
  'note',
] as const
export const correspondenceDirections = ['outbound', 'inbound', 'dialogue'] as const
export const sourceTypes = ['book', 'film', 'series', 'poem', 'essay', 'podcast', 'other'] as const
