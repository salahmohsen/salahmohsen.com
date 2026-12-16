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

## Production

The `Dockerfile` builds a production image that runs on Dokploy. Payload migrations live in `src/migrations/`. Create one with `pnpm db:migrate:create` and apply it with `pnpm db:migrate`; production never pushes schema changes. `pnpm db:migrate` expects Postgres 18 with `vector` and `pg_trgm` available, or pre-enabled by a superuser when the app role cannot `CREATE EXTENSION`.
