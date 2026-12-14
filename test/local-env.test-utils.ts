const localHosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]', 'postgres'])

/** True when `url` names a database on this machine or the CI service container. */
export const isLocalDatabaseUrl = (url: string | undefined) => {
  if (!url) return false
  try {
    return localHosts.has(new URL(url).hostname)
  } catch {
    return false
  }
}

/** Throws unless `DATABASE_URL` points at a local Postgres, so no test run can write to a hosted database. */
export const requireLocalDatabase = (env: NodeJS.ProcessEnv) => {
  if (isLocalDatabaseUrl(env.DATABASE_URL)) return
  throw new Error(
    'Refusing to run tests: DATABASE_URL must point at a local Postgres, such as postgres://postgres:postgres@localhost:54329/salahmohsen.',
  )
}
