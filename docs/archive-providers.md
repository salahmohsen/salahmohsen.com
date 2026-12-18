# Archive provider operations

One owner archive connects to one Trakt account. Only Trakt supplies movie and TV activity. TMDB and Google Books supply catalog metadata on explicit request. The Goodreads importer reads an approved historical export locally. None of these operations creates Entries, claims or interpretations, changes Entry links or sends archive content to a provider. Existing Source visibility still applies, including read access by archive agents. Encounters and the provider endpoints remain private.

## Production setup

1. Deploy the normal image with the works and encounters migrations applied. This change uses Payload's existing database KV store and requires no new migration. Use Node 26 as in the Dockerfile. Keep `SERVER_URL` equal to the browser origin including scheme and any nonstandard port, without a trailing slash.
2. Set runtime secrets through the deployment's private environment. Set `TRAKT_CLIENT_ID` and the exact registered `TRAKT_REDIRECT_URI` for refresh. No client secret is needed. Generate two independent random 32-byte values encoded as 64 hex digits for `TRAKT_STORAGE_KEY` and `TRAKT_SCHEDULE_KEY`. Keep the storage key stable across restarts and replicas, secured separately from database backups. The schedule key is optional until scheduling. Set `TMDB_READ_TOKEN` to the raw read access token and `GOOGLE_BOOKS_API_KEY` to a Books-enabled API key only when enabling these lookups. Leave providers unset in builds and tests. Never use browser-exposed variables or log request headers, bodies, queries, device codes or provider responses.
3. Redeploy with those runtime settings. Keep scheduling off through the first approved import. Take a restorable database backup before applying. Allow enough time for a full import. The server reads all pages in memory, then holds a write lock on Sources and Encounters during the database apply. Choose a quiet period for a large initial history.

## Owner authorization and private preview

In the Payload dashboard, open **Trakt watches and ratings**. Check status before starting a new authorization. Authorize replaces the pending or connected session. Follow the verification link, then check authorization after the displayed interval. Preview full sync contacts Trakt without writing archive records. Apply full sync fetches a fresh snapshot and saves it. Check the completion report and preview again to verify convergence.

The dashboard starts with **Diary only**. **All activity** pages writing and encounters separately. **Library** shows works and their editions. Log records another reading or listening encounter. A nonempty reflection adds a linked entry in the same transaction. For a watch, choose Reflect on the existing Trakt encounter. Write about links a work without a new encounter. Capture defaults to the current Cairo date and uses that date for an omitted title. Unsubmitted text disappears on navigation. Entries and works retain their existing agent visibility.

On an entry, claim, evidence record, connection or seed, expand **Claims and evidence in saved context**. An absent exact passage needs checking against the original. Chapters are shown for exact dates. Dismiss and Restore change the status field until Save. After reopening a dismissed record, Restore proposes incubating for seeds and proposed for connections. Choose a different status before saving to resume another stage.

Use a private signed-in Payload owner session on the configured origin. The following browser console helper uses the existing session cookie. It sends JSON to the same origin and never takes a credential argument.

```js
async function providers(input) {
  const response = await fetch('/api/archive/providers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    cache: 'no-store',
  })
  if (!response.ok) throw new Error('Provider request failed (' + response.status + ')')
  return response.json()
}
```

1. Only when ready to authorize, run the block below. Open the displayed verification URL and enter the code there. Beginning again replaces the previous session.

```js
{
  const device = await providers({ action: 'begin' })
  alert(
    [device.verificationUrl, device.userCode, 'Poll after ' + device.interval + ' seconds'].join(
      '\n',
    ),
  )
}
```

2. After the interval, run `await providers({ action: 'poll' })`. While pending, wait until `nextPoll` (Unix milliseconds) before polling again. Stop on `authorized`. Restart authorization on expiration or denial. The server alone receives device and token credentials.
3. Run `const preview = await providers({ action: 'sync', full: true })`. Inspect `preview.sources`, `preview.encounters`, `preview.review` and `preview.missing` privately. Preview reads the live provider and database without changing archive records or checkpoints. It can rotate credentials. No automatic sync starts from preview.
4. Only after approving the result, run `const applied = await providers({ action: 'sync', full: true, apply: true, approval: preview.approval })`. This fetches fresh pages and requires the same account that produced the preview. Compare its counts with preview and repeat the preview to verify convergence. No changes upstream or locally should yield zero creates and updates. The first commit pins a hash of the account UUID. A different account fails closed.
5. Run `await providers({ action: 'status' })` for the last successful commit and full reconciliation times in Unix milliseconds, outstanding review items, missing Encounter IDs and attribution. Incremental runs retain review findings until the next full reconciliation.

The [Trakt device and refresh flows](https://developer.trakt.tv/docs/authentication-oauth) use only `auth.trakt.tv` for OAuth POSTs. The server stores the session under AES-256-GCM in access-denied Payload KV. A database advisory lock serializes authorization and sync across workers. Before submitting a single-use refresh token the server retires it durably. A failed or interrupted refresh can require reauthorization. A subsequent media failure leaves a successful rotation intact. Restoring an older database backup can also require fresh authorization.

## Dokploy application schedule

After the first owner commit, add a scheduled command inside the running application container every hour (`17 * * * *`). Use this shell command with the same runtime environment. It needs only the image's Node binary and the running server.

```sh
node --input-type=module -e '
  const key = process.env.TRAKT_SCHEDULE_KEY
  if (!key) process.exit(1)
  const response = await fetch("http://127.0.0.1:" + (process.env.PORT || "3000") + "/api/archive/providers/run", {
    method: "POST",
    headers: { "x-archive-schedule": key },
    redirect: "error"
  })
  if (!response.ok) process.exit(1)
'
```

Run once manually inside the container after approval. Check exit status and the owner status timestamp. The schedule has one fixed operation, returns only success or failure and cannot perform lookups or start OAuth. Disable the schedule to pause. Remove the schedule key and redeploy to reject further scheduled calls. Revoke app access at Trakt to disconnect.

History overlaps the previous successful start by 24 hours. Each run fetches all movie, show, season and episode ratings. The first run, clock reversal and a day since the last full run trigger full history. Older backdated watches arrive on full reconciliation. The [Trakt API specification](https://developer.trakt.tv/openapi.json) and [pagination guide](https://developer.trakt.tv/docs/pagination) describe the filters and headers. The reader checks page identity and follows short pages to an empty page. An HTTP failure, invalid record, duplicate key or incomplete pagination aborts before checkpoint advancement. During overlap, rate limiting or provider trouble, inspect status and try a full preview when available. A failed schedule exits nonzero. No missing item is deleted.

## Payload UI contract

Import `ProviderRequest`, `providerRequest` and `providerPath` from the archive model in `model/provider-request.ts`. POST to `/api` plus that path. Require a same-origin owner session and JSON. Unknown fields are rejected. Responses are private and uncached. HTTP 400 means invalid request, 403 access denied, 415 wrong content type and 502 a redacted operation failure.

- Start with `{ action: 'local', type: 'book', query }`. Results contain local Source IDs and metadata. Search text stays local. Types also include `film` and `series`.
- Opening a provider explicitly requests `{ action: 'branding', type }` without search text. The server reads the official branding page and returns a matching HTTPS graphic URL on an allowed host. The browser loads the image without a referrer. Search stays disabled if the required graphic cannot load. A change to the provider’s branding page can require updating the image matcher.
- Only on a separate explicit owner action send `{ action: 'external', type, query }`. Send only text the owner chose to disclose. Never trigger it automatically on typing, no matches or import. Books use [Google Books volumes](https://developers.google.com/books/docs/v1/reference/volumes/list) with the key in the X-Goog-Api-Key header only. Films and series use [TMDB search](https://developer.themoviedb.org/docs/search-and-query-for-details) with Bearer authentication. Each response has `results` and `attribution`.
- Use `{ action: 'select', type, id }` for a preview with the string Google volume ID or TMDB ID. The server retrieves that edition again. Supply `target` as the verified local Source ID to attach or `'new'` to distinguish a separate edition. Add `apply: true` only after confirmation. Conflicting identifiers remain held. Selection creates no activity.
- Sync and selection return `sources` and `encounters` counts (created, updated, unchanged), persisted `sourceIds`, `missing` and `review`. Sync also returns `full`. Review includes a reason, identifiers and candidate IDs. Candidates are Encounters when an event `key` is present and Sources otherwise. Resolve title collisions by confirming exact identifiers on the appropriate Source, then preview again. Preserve owner corrections and investigate removed or rekeyed records manually. Same-day manual activity for the same target is held as a possible duplicate. Separate history IDs preserve rewatches even at identical times. Ratings are independent of watches and use the provider scale, Trakt out of 10 and Goodreads out of 5.
- Follow [Google Books branding](https://developers.google.com/books/branding). Label the action “Search Books” and the list “Google Books search results”. Place the approved Powered by Google graphic beside search and results. Preserve order, keep other results separate, and link each result prominently via its volume URL. Keep competing search logos off that page. Follow [TMDB attribution](https://developer.themoviedb.org/docs/faq) with the approved logo and this prominent notice in About or Credits. “This product uses the TMDB API but is not endorsed or certified by TMDB.” Retain provenance links on saved metadata and identify Trakt as the source of its activity.

## Approved local Goodreads export

Rehearse from a source checkout with dependencies installed and a disposable, migrated, loopback PostgreSQL 18 database with pgvector. For comparison against existing records use an approved private local restore. Set `DATABASE_URL` and a local `PAYLOAD_SECRET` privately in the shell. The CLI rejects non-loopback hosts and URL query options. Keep the export outside the checkout. Set `GOODREADS_CSV` to its local path. Run from the repository root.

```sh
export NODE_ENV=test STORAGE=local EMAIL_PROVIDER=console
pnpm db:migrate
pnpm exec payload run src/modules/archive/server/goodreads.cli.ts < "$GOODREADS_CSV"
```

Review counts for invalid rows, review holds, missing events, creates and updates. The default command only previews. After separate approval for local writes, apply and preview again.

```sh
pnpm exec payload run src/modules/archive/server/goodreads.cli.ts --apply < "$GOODREADS_CSV"
pnpm exec payload run src/modules/archive/server/goodreads.cli.ts < "$GOODREADS_CSV"
```

Only the CSV header and catalog or activity columns are consumed. Book Id and Title are required. Duplicate IDs, bad checksums, inconsistent ISBN pairs, invalid dates and invalid ratings are quarantined. Malformed CSV aborts. Zero means unrated. Read Count creates separate ordinal encounters. Only Date Read dates the last one, and a date alone records one read. Date Added and shelves never imply reading. Want and in-progress shelves can seed catalog status. Private notes and reviews are discarded. The CLI prints counts only and makes no provider calls.

### Approved deployment import

Use the deployed source revision after verifying the migration and a fresh restorable backup. Connect to the verified database through a private loopback tunnel. Supply the production environment privately, including the exact server origin, and keep the export on the operator machine. Production requires both `NODE_ENV=production` and `--deployed`. First preview, compare with rehearsal and investigate differences before applying. Repeat the preview to confirm zero creates and updates.

```sh
pnpm exec payload run src/modules/archive/server/goodreads.cli.ts --deployed < "$GOODREADS_CSV"
pnpm exec payload run src/modules/archive/server/goodreads.cli.ts --deployed --apply < "$GOODREADS_CSV"
pnpm exec payload run src/modules/archive/server/goodreads.cli.ts --deployed < "$GOODREADS_CSV"
```
