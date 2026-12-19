import { drizzle } from '@payloadcms/db-postgres/drizzle/node-postgres'
import { getPayload, type Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { migrations } from '@/migrations'
import { contentFingerprint } from '@/modules/archive/model/content-fingerprint'
import config from '@/payload.config'

type Migration = (typeof migrations)[number]

const registered = (name: string) => {
  const migration = migrations.find((item) => item.name === name)
  if (!migration) throw new Error(`Missing migration ${name}`)
  return migration
}

const target = registered('20261217_151044_archive_correspondence_threads')
const earlier = migrations.slice(0, migrations.indexOf(target))
const works = registered('20261218_150516_archive_works_and_encounters')
const owner = 'Owner Name'
const lexical = JSON.stringify({ root: { type: 'root', children: [], version: 1 } })
const writtenAt = '1902-03-04T08:30:00.000Z'

const refs = {
  inboundExact: 'gmail:msg:test-1',
  inboundAlias: 'gmail:msg:test-2',
  inboundAmbiguous: 'gmail:msg:test-3',
  inboundUnmatched: 'gmail:msg:test-4',
  outbound: 'gmail:msg:test-5',
  dirty: 'gmail:msg:test-6',
  diary: 'diary:test-7',
}

const entrySeeds = [
  [refs.inboundExact, 'correspondence', '  mina halim ', 'inbound'],
  [refs.inboundAlias, 'correspondence', 'Mina H', 'inbound'],
  [refs.inboundAmbiguous, 'correspondence', 'T.H.', 'inbound'],
  [refs.inboundUnmatched, 'correspondence', 'ليلى مراد', 'inbound'],
  [refs.outbound, 'correspondence', owner, 'outbound'],
  [refs.dirty, 'correspondence', '', null],
  [refs.diary, 'diary', null, null],
] as const

function createMigrationDb(payload: Payload, database: string) {
  const { pg } = payload.db
  if (!pg) throw new Error('The migration test requires the PostgreSQL adapter')
  const url = new URL(process.env.DATABASE_URL ?? '')
  url.pathname = `/${database}`
  return drizzle(new pg.Client(url.toString()))
}

describe('archive correspondence threads migration', () => {
  let payload: Payload
  let database: string | undefined
  let db: ReturnType<typeof createMigrationDb>
  let people: Record<string, number>
  let versionOfExact = 0

  const query = <Row extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
    db.$client.query<Row>(text, values)

  const run = (direction: 'up' | 'down', migration: Migration) =>
    migration[direction]({ db, payload, req: {} } as never)

  const failure = async (action: Promise<unknown>) => {
    const outcome = await action.then(
      () => undefined,
      (error: unknown) => error as { message: string; cause?: { message: string } },
    )
    return outcome?.cause?.message ?? outcome?.message ?? ''
  }

  const messages = async () =>
    (
      await query<{
        ref: string
        direction: string | null
        sent_at: Date | null
        body: string | null
        external_id: string | null
        _order: number
        _uuid: string
        from_id: number | null
      }>(
        `SELECT e.processing_import_ref AS ref, m.direction, m.sent_at, m.body, m.external_id, m._order, m._uuid, m.from_id
         FROM entries_correspondence_messages m JOIN entries e ON e.id = m._parent_id ORDER BY e.id`,
      )
    ).rows

  const columns = async (table: string) =>
    (
      await query<{ column_name: string; is_nullable: string }>(
        'SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name = $1',
        [table],
      )
    ).rows

  const expectedSenders = () => ({
    [refs.inboundExact]: people.mina,
    [refs.inboundAlias]: people.mina,
    [refs.inboundAmbiguous]: null,
    [refs.inboundUnmatched]: null,
    [refs.outbound]: null,
    [refs.dirty]: null,
  })

  const expectContent = async (migrated: boolean) => {
    for (const [table, prefix, path] of [
      ['entries', '', 'subjects'],
      ['_entries_v', 'version_', 'version.subjects'],
    ] as const) {
      const { rows } = await query<{
        title: string
        bodyText: string
        fingerprint: string
        subjects: number[]
      }>(
        `SELECT ${prefix}title AS title, ${prefix}body_text AS "bodyText",
          ${prefix}processing_content_fingerprint AS fingerprint,
          ARRAY(SELECT people_id FROM ${table}_rels WHERE parent_id = e.id AND path = $1 ORDER BY "order") AS subjects
         FROM ${table} e WHERE ${prefix}kind = 'correspondence' ORDER BY id`,
        [path],
      )
      const headers: Record<string, string> = {
        [refs.inboundExact]: 'inbound | Mina Halim',
        [refs.inboundAlias]: 'inbound | Mina Halim',
        [refs.inboundAmbiguous]: 'inbound | unknown',
        [refs.inboundUnmatched]: 'inbound | unknown',
        [refs.outbound]: 'outbound | Owner',
        [refs.dirty]: 'unknown | unknown',
      }
      expect(rows).toHaveLength(prefix ? 1 : 6)
      for (const { title, bodyText, fingerprint, subjects } of rows) {
        const header = migrated ? `[1902-03-04 | ${headers[title]}]\n` : ''
        expect(bodyText).toBe(`${header}text of ${title}`)
        expect(fingerprint).toBe(
          contentFingerprint({
            title,
            kind: 'correspondence',
            language: 'ar-eg',
            datePrecision: 'exact',
            bodyText,
          }),
        )
        if (migrated) {
          const existing = title === refs.inboundAlias ? [people.nadia] : []
          const sender = expectedSenders()[title]
          expect(subjects).toEqual(sender ? [...existing, sender] : existing)
        }
      }
    }
  }

  const expectMigrated = async () => {
    await expectContent(true)
    const rows = await messages()
    expect(rows.map((row) => row.ref)).toEqual(Object.keys(expectedSenders()))
    expect(Object.fromEntries(rows.map((row) => [row.ref, row.from_id]))).toEqual(expectedSenders())
    for (const row of rows) {
      expect(row._order).toBe(1)
      expect(row._uuid).toMatch(/^[0-9a-f]{24}$/)
      expect(row.external_id).toBe(row.ref)
      expect(row.body).toBe(`text of ${row.ref}`)
      expect(row.sent_at?.toISOString()).toBe(writtenAt)
    }
    expect(Object.fromEntries(rows.map((row) => [row.ref, row.direction]))).toEqual({
      [refs.inboundExact]: 'inbound',
      [refs.inboundAlias]: 'inbound',
      [refs.inboundAmbiguous]: 'inbound',
      [refs.inboundUnmatched]: 'inbound',
      [refs.outbound]: 'outbound',
      [refs.dirty]: null,
    })
    const channels = await query<{ ref: string; channel: string | null }>(
      'SELECT processing_import_ref AS ref, correspondence_channel AS channel FROM entries ORDER BY id',
    )
    expect(Object.fromEntries(channels.rows.map((row) => [row.ref, row.channel]))).toEqual({
      ...Object.fromEntries(Object.keys(expectedSenders()).map((ref) => [ref, 'email'])),
      [refs.diary]: null,
    })
    const versions = await query<{ from_id: number | null; channel: string | null; kind: string }>(
      `SELECT m.from_id, v.version_correspondence_channel AS channel, v.version_kind AS kind
       FROM _entries_v v LEFT JOIN _entries_v_version_correspondence_messages m ON m._parent_id = v.id ORDER BY v.id`,
    )
    expect(versions.rows).toEqual([
      { from_id: people.mina, channel: 'email', kind: 'correspondence' },
      { from_id: null, channel: null, kind: 'diary' },
    ])
  }

  beforeAll(async () => {
    payload = await getPayload({ config })
    const name = `salahmohsen_mig_${process.pid}_${Date.now()}`
    await payload.db.pool.query(`CREATE DATABASE "${name}"`)
    database = name
    db = createMigrationDb(payload, database)
    await db.$client.connect()
    for (const migration of earlier) await run('up', migration)

    const person = async (name: string, aliases: string[] = []) => {
      const { rows } = await query<{ id: number }>(
        'INSERT INTO people (name) VALUES ($1) RETURNING id',
        [name],
      )
      const id = rows[0]?.id ?? 0
      for (const [order, value] of aliases.entries()) {
        await query('INSERT INTO people_aliases (_order, _parent_id, value) VALUES ($1, $2, $3)', [
          order + 1,
          id,
          value,
        ])
      }
      return id
    }
    people = {
      mina: await person('Mina Halim', ['Mina H']),
      nadia: await person('Nadia Karim'),
      tarek: await person('Tarek Hossam', ['T.H.']),
      salim: await person('سليم', ['T.H.']),
    }
    for (const [ref, kind, sender, direction] of entrySeeds) {
      const { rows } = await query<{ id: number }>(
        `INSERT INTO entries (title, kind, body, body_text, written_at, processing_import_ref,
           correspondence_thread_ref, correspondence_sender, correspondence_recipient, correspondence_direction)
         VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [
          ref,
          kind,
          lexical,
          `text of ${ref}`,
          writtenAt,
          ref,
          kind === 'correspondence' ? 'gmail:thread:test' : null,
          sender,
          sender === null ? null : direction === 'outbound' ? 'Nadia Karim' : owner,
          direction,
        ],
      )
      const id = rows[0]?.id ?? 0
      if (ref === refs.inboundAlias) {
        await query(
          `INSERT INTO entries_rels (parent_id, "order", path, people_id)
           VALUES ($1, 1, 'subjects', $2), ($1, 2, 'subjects', $3)`,
          [id, people.nadia, people.mina],
        )
      }
      const exactOrDiary = ref === refs.inboundExact || ref === refs.diary
      if (exactOrDiary) {
        const version = await query<{ id: number }>(
          `INSERT INTO _entries_v (parent_id, version_title, version_kind, version_body, version_body_text,
             version_written_at, version_processing_import_ref, version_correspondence_sender, version_correspondence_direction)
           VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9) RETURNING id`,
          [id, ref, kind, lexical, `text of ${ref}`, writtenAt, ref, sender, direction],
        )
        if (ref === refs.inboundExact) versionOfExact = version.rows[0]?.id ?? 0
      }
    }
  })

  afterAll(async () => {
    if (!database) return
    const drop = `DROP DATABASE IF EXISTS "${database}"`
    try {
      await db?.$client.end()
    } catch (error) {
      try {
        await payload.db.pool.query(`${drop} WITH (FORCE)`)
      } catch (dropError) {
        throw new AggregateError([error, dropError], 'Migration database cleanup failed')
      }
      throw error
    }
    await payload.db.pool.query(drop)
  })

  it.each([
    ['entries_rels', 'entries', 'attachments'],
    ['_entries_v_rels', '_entries_v', 'version.attachments'],
  ])('refuses an attachment in %s independently', async (table, parent, path) => {
    const [entry] = (await query<{ id: number }>(`SELECT id FROM ${parent} ORDER BY id LIMIT 1`))
      .rows
    const media = await query<{ id: number }>(
      'INSERT INTO private_media DEFAULT VALUES RETURNING id',
    )
    const relation = await query<{ id: number }>(
      `INSERT INTO ${table} (parent_id, path, private_media_id) VALUES ($1, $3, $2) RETURNING id`,
      [entry?.id, media.rows[0]?.id, path],
    )

    try {
      expect(await failure(run('up', target))).toContain(
        `attachments still set: ${table}(private_media_id)=1`,
      )
    } finally {
      await query(`DELETE FROM ${table} WHERE id = $1`, [relation.rows[0]?.id])
    }
  })

  it.each([
    ['entries', ''],
    ['_entries_v', 'version_'],
  ])('blocks dialogue and missing message text in %s before DDL', async (table, prefix) => {
    const match = `WHERE ${prefix}processing_import_ref = $1`
    const set = (fields: string) =>
      query(`UPDATE ${table} SET ${fields} ${match}`, [refs.inboundExact])
    const direction = prefix + 'correspondence_direction'
    const body = prefix + 'body'
    try {
      await set(`${direction} = 'dialogue'`)
      expect(await failure(run('up', target))).toContain('dialogue or missing correspondence text')
      const rich = JSON.stringify({
        root: {
          type: 'root',
          children: [{ type: 'paragraph', children: [{ type: 'text', text: 'Keep' }] }],
        },
      })
      await set(`${direction} = 'inbound', ${body} = '${rich}'::jsonb, ${body}_text = NULL`)
      expect(await failure(run('up', target))).toContain('dialogue or missing correspondence text')
    } finally {
      await set(
        `${direction} = 'inbound', ${body} = '${lexical}'::jsonb, ${body}_text = 'text of ' || $1`,
      )
    }
  })

  it('moves each legacy row into one message and links senders by exact name or alias', async () => {
    await run('up', target)

    await expectMigrated()
    const entryColumns = await columns('entries')
    expect(entryColumns.map((column) => column.column_name)).not.toEqual(
      expect.arrayContaining(['correspondence_sender']),
    )
    expect(entryColumns.find((column) => column.column_name === 'body')?.is_nullable).toBe('YES')
    for (const table of ['entries', '_entries_v', 'entries_rels', '_entries_v_rels']) {
      const names = (await columns(table)).map((column) => column.column_name)
      expect(
        names.filter((name) => /correspondence_(sender|recipient|direction)/.test(name)),
      ).toEqual([])
      expect(names).not.toContain('private_media_id')
    }
    const constraints = await query<{ conname: string; confdeltype: string }>(
      `SELECT conname, confdeltype FROM pg_constraint WHERE conname IN (
         'entries_correspondence_messages_from_id_people_id_fk',
         '_entries_v_version_correspondence_messages_from_id_people_id_fk')`,
    )
    expect(constraints.rows.map((row) => row.confdeltype)).toEqual(['n', 'n'])
    const leftover = await query<{ n: string }>(
      "SELECT count(*) AS n FROM pg_class WHERE relname = '_sender_person'",
    )
    expect(leftover.rows[0]?.n).toBe('0')
  })

  describe.each([
    [
      'several messages',
      `INSERT INTO entries_correspondence_messages (_order, _parent_id, _uuid, body)
       SELECT 2, id, 'extra', 'x' FROM entries WHERE processing_import_ref = '${refs.inboundExact}'`,
      `DELETE FROM entries_correspondence_messages WHERE _uuid = 'extra'`,
    ],
    [
      'a thread without a body',
      `UPDATE entries SET body = NULL WHERE processing_import_ref = '${refs.inboundExact}'`,
      `UPDATE entries SET body = '${lexical}'::jsonb WHERE processing_import_ref = '${refs.inboundExact}'`,
    ],
    [
      'a channel other than email',
      `UPDATE entries SET correspondence_channel = 'whatsapp' WHERE processing_import_ref = '${refs.inboundExact}'`,
      `UPDATE entries SET correspondence_channel = 'email' WHERE processing_import_ref = '${refs.inboundExact}'`,
    ],
    [
      'inconsistent version text',
      `UPDATE _entries_v SET version_body_text = 'changed' WHERE version_processing_import_ref = '${refs.inboundExact}'`,
      `UPDATE _entries_v SET version_body_text = E'[1902-03-04 | inbound | Mina Halim]\\ntext of ${refs.inboundExact}' WHERE version_processing_import_ref = '${refs.inboundExact}'`,
    ],
    [
      'a message text that differs from the entry text',
      `UPDATE entries_correspondence_messages SET body = 'changed' WHERE external_id = '${refs.inboundExact}'`,
      `UPDATE entries_correspondence_messages SET body = 'text of ${refs.inboundExact}' WHERE external_id = '${refs.inboundExact}'`,
    ],
  ])('rolling back with %s', (_name, damage, repair) => {
    it('is refused', async () => {
      await query(damage)

      expect(await failure(run('down', target))).toMatch(
        /cannot roll back archive_correspondence_threads/,
      )

      await query(repair)
    })
  })

  it('rolls back to the legacy columns with the sender restored as the person name', async () => {
    await run('down', target)
    await expectContent(false)

    const rows = (
      await query<{
        ref: string
        direction: string | null
        sender: string | null
        recipient: string | null
        written_at: Date
        body_text: string
        body: unknown
      }>(
        `SELECT processing_import_ref AS ref, correspondence_direction AS direction,
           correspondence_sender AS sender, correspondence_recipient AS recipient, written_at, body_text, body
         FROM entries ORDER BY id`,
      )
    ).rows
    expect(Object.fromEntries(rows.map((row) => [row.ref, row.direction]))).toEqual({
      [refs.inboundExact]: 'inbound',
      [refs.inboundAlias]: 'inbound',
      [refs.inboundAmbiguous]: 'inbound',
      [refs.inboundUnmatched]: 'inbound',
      [refs.outbound]: 'outbound',
      [refs.dirty]: null,
      [refs.diary]: null,
    })
    expect(Object.fromEntries(rows.map((row) => [row.ref, row.sender]))).toEqual({
      [refs.inboundExact]: 'Mina Halim',
      [refs.inboundAlias]: 'Mina Halim',
      [refs.inboundAmbiguous]: null,
      [refs.inboundUnmatched]: null,
      [refs.outbound]: null,
      [refs.dirty]: null,
      [refs.diary]: null,
    })
    expect(rows.every((row) => row.recipient === null)).toBe(true)
    for (const row of rows) {
      expect(row.written_at.toISOString()).toBe(writtenAt)
      expect(row.body_text).toBe(`text of ${row.ref}`)
      expect(row.body).toEqual(JSON.parse(lexical))
    }
    const version = await query<{ sender: string | null }>(
      'SELECT version_correspondence_sender AS sender FROM _entries_v WHERE id = $1',
      [versionOfExact],
    )
    expect(version.rows[0]?.sender).toBe('Mina Halim')
    const gone = await query<{ n: string }>(
      `SELECT count(*) AS n FROM pg_class WHERE relname IN
         ('entries_correspondence_messages', '_entries_v_version_correspondence_messages')`,
    )
    expect(gone.rows[0]?.n).toBe('0')
    const body = (await columns('entries')).find((column) => column.column_name === 'body')
    expect(body?.is_nullable).toBe('NO')
  })

  it('applies again and resolves the restored sender names to the same people', async () => {
    await run('up', target)

    await expectMigrated()
  })

  it('preserves writing, threads and versions across the works migration and its rollback', async () => {
    await query(`INSERT INTO sources (title, type) VALUES ('Legacy', 'book');
      INSERT INTO creative_seeds (working_question, seed_type, status) VALUES ('Legacy?', 'arc', 'compost');
      INSERT INTO _creative_seeds_v (version_working_question, version_seed_type, version_status) VALUES ('Earlier?', 'arc', 'published')`)
    const previous = async () =>
      (
        await query(`
      SELECT body, body_text, processing_content_fingerprint, processing_import_ref FROM entries
      UNION ALL SELECT version_body, version_body_text, version_processing_content_fingerprint, version_processing_import_ref FROM _entries_v
      ORDER BY 4, 2`)
      ).rows
    const writing = await previous()
    const checkPrevious = async () => {
      expect(await previous()).toEqual(writing)
      await expectMigrated()
      expect((await query('SELECT working_question, status FROM creative_seeds')).rows).toEqual([
        { working_question: 'Legacy?', status: 'compost' },
      ])
      expect((await query('SELECT version_status FROM _creative_seeds_v')).rows).toEqual([
        { version_status: 'published' },
      ])
    }
    await run('up', works)
    await checkPrevious()
    expect((await query('SELECT identifiers_google_books_id FROM sources')).rows).toEqual([
      { identifiers_google_books_id: null },
    ])
    await query("UPDATE _entries_v SET version_processing_extraction_version = 'v1'")
    expect(await failure(run('down', works))).toContain(
      'cannot roll back archive_works_and_encounters',
    )
    await query('UPDATE _entries_v SET version_processing_extraction_version = NULL')
    await query("INSERT INTO encounters (source_id, activity) SELECT id, 'read' FROM sources")
    expect(await failure(run('down', works))).toContain(
      'cannot roll back archive_works_and_encounters',
    )
    await query('DELETE FROM encounters')
    await run('down', works)
    await checkPrevious()
    expect(await columns('encounters')).toEqual([])
    await run('up', works)
    await checkPrevious()
  })
})
