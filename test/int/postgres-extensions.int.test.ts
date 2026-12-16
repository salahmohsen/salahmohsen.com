import { getPayload } from 'payload'
import { expect, it } from 'vitest'

import config from '@/payload.config'

it('installs vector and pg_trgm on PostgreSQL 18', async () => {
  const payload = await getPayload({ config })
  const extensions = await payload.db.pool.query<{ extname: string }>(
    'SELECT extname FROM pg_extension',
  )
  const version = await payload.db.pool.query<{ server_version_num: string }>(
    'SHOW server_version_num',
  )

  expect(extensions.rows.map((row) => row.extname)).toEqual(
    expect.arrayContaining(['vector', 'pg_trgm']),
  )
  expect(Number(version.rows[0]?.server_version_num)).toBeGreaterThanOrEqual(180000)
})
