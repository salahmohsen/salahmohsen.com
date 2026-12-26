import { deepStrictEqual, strictEqual } from 'node:assert'
import type { Control } from '@/modules/archive/model/conversation'

export async function finishTurn(
  response: Promise<Response>,
  poll: (body: Extract<Control, { turnId: string }>) => Promise<Response>,
) {
  const start = await response
  if (start.status !== 202) return start
  const { turnId } = await start.json()
  for (;;) {
    const next = await poll({ action: 'poll', turnId })
    const { status, ...body } = await next.json()
    if (status === 'running') {
      deepStrictEqual(body, {})
      continue
    }
    if (next.ok) strictEqual(status, 'completed')
    return Response.json(body, { status: next.status })
  }
}

export function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
