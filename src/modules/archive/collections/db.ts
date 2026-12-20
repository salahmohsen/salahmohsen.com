import { sql, type PostgresAdapter } from '@payloadcms/db-postgres'
import type { SQL } from '@payloadcms/db-postgres/drizzle'
import { commitTransaction, initTransaction, killTransaction, type PayloadRequest } from 'payload'

const postgres = (req: PayloadRequest) => req.payload.db as unknown as PostgresAdapter

/** Rows of a read on the pool, outside any transaction. */
export const readRows = async <Row extends Record<string, unknown>>(
  req: PayloadRequest,
  query: SQL,
) => (await postgres(req).drizzle.execute<Row>(query)).rows

/** Runs `query` on this request's open transaction; throws when there is none so a write can never auto-commit. */
export const txRows = async <Row extends Record<string, unknown>>(
  req: PayloadRequest,
  query: SQL,
) => {
  const id = await req.transactionID
  const session = id === undefined ? undefined : postgres(req).sessions[id]
  // WARNING: a failed payload.create/update inside the transaction kills it and clears req.transactionID.
  if (!session) throw new Error('Archive write attempted outside its transaction')
  return session.db.execute<Row>(query)
}

/** Runs `work` in one Postgres transaction it opens on `req`; throws when one is already open so two tool calls can never share a transaction. */
export const inTransaction = async <T>(req: PayloadRequest, work: () => Promise<T>) => {
  const owns = await initTransaction(req)
  if (!owns) throw new Error('Archive transaction was already open on this request')
  try {
    const result = await work()
    await commitTransaction(req)
    return result
  } catch (error) {
    await killTransaction(req)
    throw error
  }
}

/** Runs `steps` one after another and returns their results in order; a transaction has one connection, so queries would only queue, and the order fixes lock order. */
export const inOrder = <const Steps extends readonly (() => Promise<unknown>)[]>(steps: Steps) =>
  steps.reduce(
    (done, step) => done.then((results) => step().then((result) => [...results, result])),
    Promise.resolve<unknown[]>([]),
  ) as unknown as Promise<{ [Key in keyof Steps]: Awaited<ReturnType<Steps[Key]>> }>

/** `expression` as an ISO 8601 UTC string; raw queries return timestamps as driver text, not `Date`. */
export const isoUtc = (expression: SQL) =>
  sql`to_char(${expression} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`

/** pgvector text literal of an already-validated finite vector; bind it as a parameter with `::vector`. */
export const vectorParam = (vector: readonly number[]) => JSON.stringify(vector)
