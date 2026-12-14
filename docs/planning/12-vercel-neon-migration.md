# Vercel, Neon, and R2 migration

Implemented and verified locally on 2026-11-07. No remote Neon, Vercel, or Cloudflare account was accessed. No deployment or remote migration was performed.

## Runtime and content behavior

The app now uses the Node.js Next runtime, Payload's Postgres adapter, and R2 through Payload's S3 storage adapter. Both new Payload packages are pinned to 3.82.1, matching Payload. The Workers D1/R2 adapters, OpenNext, Wrangler, Worker environment declarations, and deployment scripts were removed. The reason for the runtime change is the reported Worker free-plan bundle-size limit.

Collections, globals, access controls, draft rules, private fields, MIME restrictions, and publication validation are unchanged. Crop and focal-point controls remain disabled to preserve the current editorial workflow; this is no longer a Workers restriction. Tests disable S3 entirely and store uploads in a temporary local directory.

When R2_PUBLIC_URL is set, generated media URLs use that public domain and bypass Payload's file proxy. This matches the existing public-media access policy; it does not change authenticated create/update/delete access. Without it, Payload serves files through its file route. R2_ENDPOINT is the S3 API endpoint, not the public delivery URL. S3 uses region `auto`, explicit credentials, and path-style addressing.

The inquiry route forwards the first x-forwarded-for address to Turnstile, falling back to x-real-ip. The existing inquiry validation, same-host Origin check, fail-closed production Turnstile behavior, and notification handling remain unchanged.

Next redirects and extension aliases remain. The build retains `--webpack` because these extension aliases are configured through the existing Webpack callback. No extra serverExternalPackages are configured. The removed public/_headers contained only immutable caching for Next static assets, which Next already handles, and no security headers.

## Environment

Configure server values separately in Vercel preview and production environments. Never commit secret values. `.env.example` contains names and local defaults only.

| Variable                       | Purpose                                                                                       |
| ------------------------------ | --------------------------------------------------------------------------------------------- |
| DATABASE_URL                   | Postgres connection string; local Docker for development, Neon for deployment                 |
| PAYLOAD_SECRET                 | Private Payload signing/encryption secret                                                     |
| R2_BUCKET                      | Existing R2 bucket name                                                                       |
| R2_ENDPOINT                    | Account's R2 S3 API endpoint                                                                  |
| R2_ACCESS_KEY_ID               | Server-only S3 API access key for that bucket                                                 |
| R2_SECRET_ACCESS_KEY           | Server-only S3 API secret                                                                     |
| R2_PUBLIC_URL                  | Optional public custom domain for direct file delivery                                        |
| SITE_URL                       | Canonical public URL including scheme                                                         |
| TURNSTILE_SECRET_KEY           | Server-side Turnstile key; required for production inquiry acceptance                         |
| NEXT_PUBLIC_TURNSTILE_SITE_KEY | Browser Turnstile key; provide at build time                                                  |
| RESEND_API_KEY                 | Optional server-only notification key                                                         |
| INQUIRY_NOTIFY_TO              | Notification recipient                                                                        |
| INQUIRY_NOTIFY_FROM            | Sender on a verified Resend domain                                                            |
| TEST_DATABASE_URL              | Test-only override; defaults to postgres://postgres:postgres@localhost:54329/salahmohsen_test |

## Explicit migrations

Automatic schema push remains disabled. The initial Postgres migration is `20261107_101621_initial`. The former SQLite migrations and snapshots are preserved byte-for-byte under `archive/d1-migrations`, excluded from TypeScript compilation, and are not loaded by Payload. This is a fresh schema, not a D1 data transfer. Existing content needs a separately designed export/import procedure before cutover.

The generated SQL was reviewed and applied locally. It creates 34 tables: Users and sessions; Media; Sites, Projects, Inquiries and their child tables; Profile and Developer homepage with child arrays and relationships; all four configured version families; and Payload's KV, locks, preferences, and migration metadata. Project Lexical blocks are stored inside `projects.body` and `_projects_v.version_body` JSONB, rather than separate block tables. The feature-video publication test exercises a block round trip. Generated migration argument imports were marked as types to allow migration loading under the test runner.

```sh
pnpm payload migrate:create <name>
pnpm migrate
pnpm payload migrate:status
```

Review generated SQL before application, especially destructive operations and relationships. Never run a production migration without a backup branch. Rehearse migrations and application behavior on a separate Neon staging branch. Verify the connection string's branch before every operator migration. Restoring a database branch and restoring object storage are separate concerns.

Migrations are a separate controlled release step before build, rather than an automatic buildCommand. Payload documents migration-before-build workflows, but a preview build pointed at a shared database would otherwise mutate that database. No vercel.json was added. Apply compatible migrations first, then build and deploy using the corresponding branch's DATABASE_URL. Neon backups, branching, pooling, and deployment orchestration were not exercised here.

## Local verification

```sh
# Loopback-only disposable Postgres 17; Docker CLI locally is /usr/local/bin/docker.
docker run -d --name salahmohsen-pg -p 127.0.0.1:54329:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=salahmohsen_test postgres:17
# Supply DATABASE_URL and a generated PAYLOAD_SECRET in the environment.
pnpm migrate
pnpm test:int
npx tsc --noEmit
pnpm build
pnpm payload migrate:status
pnpm start --hostname 127.0.0.1 --port 3100
```

Each integration run drops and recreates the public schema, initializes Payload, and calls payload.db.migrate(). The test target must be a localhost/loopback database ending in `_test`; connection-string query overrides are rejected. This prevents accidental reset of a remote database. Tests replace DATABASE_URL with this target, generate an ephemeral secret in memory, disable S3, and remove temporary uploaded files afterward.

The D1-specific original-media upgrade test was removed because SQLite's upgrade path cannot run on Postgres. All 17 other original tests retain their assertions. A new test checks that an image actually exists on temporary local disk and receives a Payload file URL. The resulting suite has 18 tests.

Placeholder seeding rejects NODE_ENV=production, non-Postgres URLs, nonlocal hosts, and connection-string query overrides before initializing Payload. Use pnpm seed:local only after local migration. The idempotency/content seed test still passes.

Observed results:

- Docker reported Postgres 17 accepting connections. The database contained 34 public tables after migration.
- `pnpm test:int`: 18 passed in 2.43 seconds on the final dependency set. Expected inquiry logs included missing notifications and production rejection without Turnstile.
- `npx tsc --noEmit`: exit 0, no diagnostics.
- `pnpm build`: exit 0 on a fresh database with only migrated tables, nine static pages generated. The final build compiled successfully without compiler warnings; the first build had emitted a warning summary. The sitemap remains intentionally force-dynamic and appeared as a dynamic route.
- Seed CLI checks with production mode and with a query-string host override both exited 1 with the expected local-only rejection, before connecting.
- `pnpm payload migrate:status`: initial migration, batch 1, Ran Yes.
- Production Next server on loopback: GET /admin 200; GET /sitemap.xml 200; cross-origin POST /inquiries 403 with the existing rejection response.

The Next server and the container started for verification were stopped afterward. No persistent development database outside this disposable container was reset.

## Remaining unverified items

A real Neon connection, real R2 upload/download through the S3 API, public R2 delivery, and a Vercel-hosted build remain unverified. Local next build is not a Vercel deployment test. Real Turnstile, Resend delivery, browser flows, and media transfer from D1 remain unverified.

Payload's Vercel guidance documents a 4.5 MB server-upload request limit. Direct client uploads and bucket CORS are not configured in this change; larger videos need that follow-up before deployment. The first install exposed an AWS SDK peer mismatch, so pnpm overrides now pin client-s3 and lib-storage together at 3.984.0. The existing TypeScript 6/tsconfck peer warning remains. This dependency alignment does not establish real S3 connectivity.

## Documentation consulted

Context7 resolved Payload and returned the v3.82.0 documentation, the closest indexed version to installed 3.82.1. The [storage adapter documentation](https://github.com/payloadcms/payload/blob/v3.82.0/docs/upload/storage-adapters.mdx) describes R2 S3 addressing and public URL behavior. The [S3 package README](https://github.com/payloadcms/payload/blob/v3.82.0/packages/storage-s3/README.md) documents Vercel's upload limit. The [migration documentation](https://github.com/payloadcms/payload/blob/v3.82.0/docs/database/migrations.mdx) describes explicit migration workflows. Installed 3.82.1 packages supplied the migration and configuration types used in local verification.
