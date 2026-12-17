/** Runs `step` on each item one after another, because steps that share one transaction connection must not overlap. */
export const inSequence = async <Item, Out>(items: Item[], step: (item: Item) => Promise<Out>) => {
  const results: Out[] = []
  await items.reduce(
    (previous, item) => previous.then(() => step(item)).then((result) => void results.push(result)),
    Promise.resolve(),
  )
  return results
}
