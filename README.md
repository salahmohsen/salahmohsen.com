# salahmohsen.com

Salah Mohsen's portfolio and personal system: a TanStack Start app with Payload CMS on Postgres, built on the Arc design system. It grows by modules, one per area of life or work.

## Local setup

1. `pnpm agents:setup` installs dependencies and the commit hooks.
2. `cp .env.example .env` and fill in `PAYLOAD_SECRET` (`openssl rand -hex 32`). `.env.schema` lists every variable and validates them on start.
3. `docker compose up -d postgres` starts the database on port 54329. It runs Postgres 18 with `vector` and `pg_trgm`; an existing Postgres 17 `pgdata` volume must be recreated (`docker compose down -v`) or dumped and restored first.
4. `pnpm dev` serves the site on http://localhost:3000 and the admin on http://localhost:3000/admin.

## Working in this repo

- [AGENTS.md](AGENTS.md): rules for people and agents.
- [.agents/architecture.md](.agents/architecture.md): where code lives and which imports are allowed.
- [.agents/workflow.md](.agents/workflow.md): checks, tests and commits.
- `pnpm check` runs every static check. `pnpm test:unit` and `pnpm test:int` run the tests.

## Legacy thread recovery

Run `pnpm archive:import:timeline --bundle <file> --dry-run` after migrating. Preview and apply both stop on missing legacy thread references. To locate candidates privately, run this read-only query on the migrated archive and compare the message references with the reviewed bundle.

```sql
SELECT e.id, e.processing_import_ref, m.external_id, e.deleted_at
FROM entries e JOIN entries_correspondence_messages m ON m._parent_id = e.id
WHERE e.kind = 'correspondence' AND e.processing_import_ref LIKE 'gmail:msg:%'
  AND coalesce(e.correspondence_thread_ref, '') = ''
ORDER BY e.id;
```

For each affected entry, confirm it contains exactly one message whose external ID matches the import reference. Independently verify its thread ID in the original Gmail record. In Admin, open that entry and set only the empty Thread Ref to the verified `gmail:thread:<id>`. Stop on ambiguous identities, conflicting references or records you cannot edit safely. Never derive a thread ID from a message ID or overwrite an existing reference.

Preview again and review the retirement and citation counts before using `--apply`. Include every stored message for each thread. A manual row without an external ID blocks replacement and requires separate review.

## Production

The `Dockerfile` builds a production image that runs on Dokploy. Payload migrations live in `src/migrations/`. Create one with `pnpm db:migrate:create` and apply it with `pnpm db:migrate`; production never pushes schema changes. `pnpm db:migrate` expects Postgres 18 with `vector` and `pg_trgm` available, or pre-enabled by a superuser when the app role cannot `CREATE EXTENSION`.
