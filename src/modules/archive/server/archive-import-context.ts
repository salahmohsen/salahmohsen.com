import type { Payload, Where } from 'payload'

/** Everything a sync step needs: `apply` writes through `req` (one transaction), otherwise steps only read and count. */
export type ImportContext = {
  payload: Payload
  apply: boolean
  req: { transactionID: string | number } | undefined
}

export type SyncCounts = { create: number; update: number; unchanged: number }

export const emptyCounts = () => ({ create: 0, update: 0, unchanged: 0 }) satisfies SyncCounts

/** Options every Local API call of an import shares. */
export const callOptions = (context: ImportContext) =>
  ({ overrideAccess: true, depth: 0, req: context.req }) as const

export const instantOf = (value: string | null | undefined) =>
  value ? new Date(value).getTime() : null

export const sameSet = (a: Array<string | number>, b: Array<string | number>) => {
  const left = new Set(a)
  const right = new Set(b)
  return left.size === right.size && [...left].every((value) => right.has(value))
}

/** Documents of `collection` matching `where`, all of them, trashed ones included. */
export const findAll = async <Slug extends 'people' | 'sources' | 'entries' | 'life-events'>(
  context: ImportContext,
  collection: Slug,
  where: Where = {},
) => {
  const { docs } = await context.payload.find({
    collection,
    where,
    pagination: false,
    trash: true,
    ...callOptions(context),
  })
  return docs
}

/** Runs `step` on each item one after another, because every step shares one transaction connection and steps must not overlap. */
export const inSequence = async <Item, Out>(items: Item[], step: (item: Item) => Promise<Out>) => {
  const results: Out[] = []
  await items.reduce(
    (previous, item) => previous.then(() => step(item)).then((result) => void results.push(result)),
    Promise.resolve(),
  )
  return results
}

/** Runs the named steps in order and returns their results under the same names. */
export const runSteps = async <Steps extends Record<string, () => Promise<unknown>>>(
  steps: Steps,
) => {
  const results = await inSequence(
    Object.entries(steps),
    async ([name, step]) => [name, await step()] as const,
  )
  return Object.fromEntries(results) as { [Name in keyof Steps]: Awaited<ReturnType<Steps[Name]>> }
}
