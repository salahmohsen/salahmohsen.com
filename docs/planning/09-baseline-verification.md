# Baseline repair and verification

Verified locally on 2026-11-04 after the user explicitly authorized fixing the documented Payload v3 and OpenNext issues. Collection design remains a proposal.

## Changes

- Kept Payload and its packages at 3.82.1.
- Registered R2 through v3's `plugins` configuration.
- Removed the unavailable `generatePayloadViewport` export from the admin layout, matching the v3 template.
- Declared the `@payloadcms/next/css` side-effect import for TypeScript. The stylesheet remains imported.
- Updated Next.js and eslint-config-next from 16.4.2 to 16.4.5.
- Pinned the already installed OpenNext adapter to 1.20.16 and updated Wrangler to the compatible 4.148 series.
- Replaced the unsupported `payload build` command with `next build --webpack`, retaining the existing webpack configuration.
- Retained Next.js's generated TypeScript configuration updates for the JSX runtime and development route types.
- Added a named `local` Wrangler environment with local D1 and R2 resources.
- Made production-build configuration use disposable, nonremote bindings. Concurrent Next.js workers otherwise opened the same local SQLite files and failed with SQLITE_BUSY or SQLITE_READONLY.
- Used Node for the server integration test environment. jsdom caused esbuild's TextEncoder/Uint8Array invariant to fail while importing Wrangler.

The data structure behind the repair remains the existing Payload v3 Config with a Plugin array. No new content model or abstraction was added.

## Verification

The original compiler reproduction exited with code 2, including:

```text
error TS2305: Module '"@payloadcms/next/layouts"' has no exported member 'generatePayloadViewport'.
error TS2353: Object literal may only specify known properties, and 'storage' does not exist in type 'Config'.
```

The same compiler command now exits with code 0 and no errors:

```sh
pnpm exec tsc --noEmit --incremental false
```

The production build and full OpenNext build passed with a disposable local verification secret and local environment:

```sh
CLOUDFLARE_ENV=local pnpm build
CLOUDFLARE_ENV=local pnpm exec opennextjs-cloudflare build --env local
```

Set a local `PAYLOAD_SECRET` before running these commands. The second command produced `.open-next/worker.js`. It did not deploy anything.

The existing integration suite passed against local D1:

```sh
CLOUDFLARE_ENV=local pnpm test:int
```

Result was one test file passed and one test passed. This existing test fetches users. It is not comprehensive application coverage.

Targeted ESLint passed with zero errors. One pre-existing warning remains for the Cloudflare logger's `any` assertion.

After the integration suite initialized the local schema, the generated Worker ran under Wrangler on localhost:8791 with local D1 and R2. HTTP checks observed:

```text
GET / 200
GET /admin/login 200
GET /api/users/me 200
POST /api/users/first-register 200
GET /api/users/me 200
POST /api/media 201
GET /api/media/file/baseline-verification.txt 200
DELETE /api/media/1 200
DELETE /api/users/1 200
```

The authenticated user ID matched the created account. Downloaded file bytes matched the uploaded content. The account and file were disposable local records and were removed. An anonymous attempt to create a normal user through `/api/users` correctly returned 403. The initial owner was created through Payload's first-register endpoint instead.

The local Worker was stopped after verification. No browser or device testing was performed in this repair.

## Remaining limits

Production bindings in the top-level Wrangler configuration are still placeholders. Remote staging, migrations, production deployment, image transformations, caches, email delivery, and the eventual portfolio UI remain unverified.

The dependency install still reports the existing TypeScript 6 peer warning from the test tooling's transitive tsconfck package. The integration test passes despite that warning. This repair does not claim a warning-free dependency tree.

The adapter warns about the older Workers compatibility date, and the generated Worker has direct-eval bundler warnings from dependencies. Those warnings did not prevent building or the local runtime checks. No compatibility date or dependency-source patches were added without evidence of a failure.

## Sources

Compared installed package exports and types with the [Payload v3.82.1 admin template](<https://github.com/payloadcms/payload/blob/v3.82.1/templates/blank/src/app/(payload)/layout.tsx>). Checked package versions against the live registry and the installed OpenNext peer ranges. Used versioned Payload and current OpenNext documentation through Context7, then verified the real compiler, builds, test, and local Worker behavior.
