# Salah Mohsen portfolio

Payload CMS 3.82.1 and Next.js 16, targeting Vercel with Neon Postgres and the existing Cloudflare R2 bucket through its S3 API.

## Local setup

Use Node and pnpm versions from package.json. Copy `.env.example` to `.env`, generate a local `PAYLOAD_SECRET`, and configure R2 credentials for normal development uploads. Do not commit secrets.

```sh
pnpm install
# Bind only to loopback; this is a disposable local test database.
docker run -d --name salahmohsen-pg -p 127.0.0.1:54329:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=salahmohsen_test postgres:17
pnpm migrate
pnpm seed:local
pnpm dev
```

Open http://localhost:3000/admin to create the initial owner. Seed content is labelled placeholder content. Seeding refuses production mode and database hosts other than localhost/loopback.

## Verification

```sh
# Deletes/recreates public on TEST_DATABASE_URL (default: local DB above).
# The target must be localhost and its database name must end in _test.
pnpm test:int
npx tsc --noEmit
pnpm build
pnpm start
pnpm payload migrate:status
docker stop salahmohsen-pg
```

Integration tests disable S3 and use temporary local uploads; no R2 credentials are needed. `TEST_DATABASE_URL` overrides the test database independently of `DATABASE_URL`.

## Database and deployment

Automatic schema push is disabled. Generate reviewed migrations with `pnpm payload migrate:create <name>` and apply them with `pnpm migrate`. The initial Postgres migration creates a fresh database; it does not copy D1 data. SQLite migrations are archived under `docs/planning/archive/d1-migrations`.

Run migrations as a separate controlled release step before building. Builds do not migrate databases. Never migrate production without a backup branch; rehearse against a separate Neon staging branch first. Vercel environment variables must be scoped to the correct database branch. No custom vercel.json is required by this implementation.

`pnpm build` retains Webpack because next.config.ts supplies extension aliases for Payload's TypeScript .js imports. Server uploads on Vercel have a documented 4.5 MB request limit; direct client uploads and R2 CORS are not configured here. Larger videos need that follow-up before deployment.

See [the migration record](docs/planning/12-vercel-neon-migration.md) for configuration, verification, and remaining limits.
