/** The person a merge chain ends at: follows `mergedInto` from `start` within `mergedInto`'s keys, stopping at a cycle or an unknown id. */
export const terminalId = <Id extends number | string>(
  mergedInto: ReadonlyMap<Id, Id | null | undefined>,
  start: Id,
) => {
  const seen = new Set([start])
  let current = start
  let next = mergedInto.get(current)
  while (next != null && mergedInto.has(next) && !seen.has(next)) {
    seen.add(next)
    current = next
    next = mergedInto.get(current)
  }
  return current
}
