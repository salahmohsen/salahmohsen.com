# Inquiry, draft preview, and remaining backend gaps

Verified locally on 2026-11-07. This records the backend additions after the first collection implementation. No production deployment, remote migration, or external notification was performed.

## Public inquiry flow

`POST /inquiries` accepts JSON or form data. The route requires an Origin header whose host, including port, matches the request URL. This check does not compare schemes. A declared Content-Length above 16,384 bytes returns 413 before parsing. Invalid JSON or unreadable form data returns 400.

The library trims string fields and requires name, email, and message. Name allows 120 characters, email 254, and message 5,000. Email must match the library's email pattern. Optional company, service, timing, and budget each allow 200 characters. The optional project slug allows 100. Unknown fields are not stored.

The honeypot field is `website`. After field validation, a nonempty trimmed string in this field returns the normal success response without storing an inquiry or sending a notification. Invalid required fields still return validation errors before the honeypot is considered.

The route reads the Turnstile token from `cf-turnstile-response`, falling back to `turnstileToken`, and passes `cf-connecting-ip` when present. With a configured secret, the library verifies the token through Cloudflare Siteverify. A missing token, unsuccessful verification, or verification exception returns 403. An absent secret allows local nonproduction submissions but returns 503 in production. The honeypot response precedes this check.

Accepted inquiries are stored with status `new` using trusted system access. The Inquiries collection remains closed to anonymous access. Source-site lookup selects the publicly readable developer site. A supplied project slug is resolved through public project access; unknown or inaccessible projects do not prevent storage.

Only after storage succeeds does the library attempt a plain-text Resend notification. The sender and recipient come from environment variables, and the visitor's email becomes the reply-to address. Missing notification configuration, an unsuccessful response, or a request exception produces a warning. The stored inquiry remains available and the response remains successful.

## Responses shown to a visitor

These are the endpoint's JSON responses. Form rendering and browser presentation were not tested in this verification.

| Status | Condition | Response content |
| --- | --- | --- |
| 200 | Stored inquiry or valid honeypot submission | `{"ok":true}` |
| 400 | Unreadable request body | `Could not read the submission.` |
| 400 | Invalid fields | `ok: false` and field-specific `errors`, such as `Enter your name.` or `Enter a valid email address.` |
| 403 | Missing or different Origin host | `Cross-origin submissions are not allowed.` |
| 403 | Failed Turnstile check | `Spam check failed. Reload and try again.` |
| 413 | Declared Content-Length above 16 KB | `Submission too large.` |
| 503 | Production submission without a Turnstile secret | `Contact form unavailable. Email me instead.` |

Responses containing a message also include `ok: false`. Storage errors are not converted into one of these handled responses by the inquiry code.

## Draft preview

The Projects admin preview link targets `/preview?collection=projects&slug=<slug>`. The route authenticates the current CMS user through request headers. An unauthenticated request returns 401 with `Sign in to the CMS to preview drafts.`

Only the `projects` collection and lowercase alphanumeric slugs separated by single hyphens are accepted. An invalid target returns 400 with `Unknown preview target.` A valid authenticated request enables Next draft mode and redirects to `/projects/<slug>`.

Visit `/preview?exit=1` to disable draft mode and redirect to `/`. The exit branch runs before authentication. The project detail page at `/projects/[slug]` is not built in the inspected checkout, so the preview redirect currently targets a missing page and leads to 404. Authentication, draft cookies, and this redirect were inspected in source but were not exercised in a browser or Next server.

## Local placeholder seed

`pnpm seed:local` sets `CLOUDFLARE_ENV=local` and runs `scripts/seed-local.ts` through Payload. The script refuses to seed unless that environment is exactly `local`. The named local Wrangler environment uses nonremote D1 and R2 bindings. Normal development seeding uses local persistent state; the verification below uses nonpersistent test bindings instead.

The seed creates two published placeholder projects with a placeholder cover and clearly labelled content. It skips projects with the existing placeholder slugs and returns without further changes when both already exist. When it creates missing projects, it also updates the developer homepage and profile globals. This is development fixture content, not approved portfolio copy. Apply local migrations before normal seeding, as described in [the collection implementation record](./10-collections-implementation.md).

## Environment configuration

`.env.example` lists configuration names without real credentials. Worker secrets are `PAYLOAD_SECRET`, `TURNSTILE_SECRET_KEY`, and `RESEND_API_KEY`. Plain variables are `INQUIRY_NOTIFY_TO`, `INQUIRY_NOTIFY_FROM`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, and `SITE_URL`.

Payload needs its own secret. Production inquiry acceptance needs the Turnstile secret. Notifications need the Resend key and both notification addresses; they are optional for storing inquiries. The public Turnstile site key is intended for the browser widget. `SITE_URL` supplies the canonical site URL, including scheme. Neither the public site key nor SITE_URL is read by the inspected inquiry handler.

Cloudflare's public Turnstile test site key is `1x00000000000000000000AA`, and its public test secret is `1x0000000000000000000000000000000AA`. Use these only for local development. The checks below left Turnstile and notification configuration empty and made no provider requests.

The command shape for configuring a deployed Worker secret is `pnpm exec wrangler secret put <NAME> --env <ENVIRONMENT>`. This is an operator instruction, not a command executed during verification. Do not place secret values in `wrangler.jsonc`. The public browser key must also be available when building browser code that reads it.

## Route verification

A temporary HTTP harness imported the actual inquiry route's `POST` export, initialized Payload, and applied both checked-in migrations to the same disposable D1 binding. It listened on loopback and forwarded HTTP requests to that handler. This exercised the route and storage path, not just `submitInquiry`. It did not start Next or the compiled Worker.

The harness ran with `NODE_ENV=test CLOUDFLARE_ENV=local WRANGLER_SEND_METRICS=false pnpm exec tsx --tsconfig /Users/salah/Developer/salahmohsen.com/tsconfig.json /tmp/portfolio-inquiry-route-check.mts`. The temporary script generated an ephemeral Payload secret in memory and cleared Turnstile and notification variables. The Payload configuration selects `persist: false` under `NODE_ENV=test`. Both migrations, `20250929_111647` and `20261104_140452_portfolio_collections`, completed. Persistent `.wrangler` database state and remote D1 were not used.

| HTTP case | Actual status | New stored inquiries |
| --- | --- | --- |
| Valid JSON | 200 | 1 |
| Malformed JSON body `{` | 400 | 0 |
| Different Origin host | 403 | 0 |
| Valid fields with filled `website` | 200 | 0 |
| JSON body above 16 KB with Content-Length | 413 | 0 |
| Empty name/message and invalid email | 400 | 0 |
| Production flag with absent Turnstile secret | 503 | 0 |

All seven status and storage-count assertions passed. The production case changed NODE_ENV only after test bindings were initialized; it verified the rejection branch without connecting production bindings. The successful inquiry logged `Inquiry stored but the owner notification was not sent.` The production case logged `Inquiry rejected: TURNSTILE_SECRET_KEY is not configured.` The harness closed its HTTP listener and destroyed Payload after the checks.

The existing integration suite also passed all 17 tests in 6.54 seconds with `NODE_ENV=test CLOUDFLARE_ENV=local TURNSTILE_SECRET_KEY='' RESEND_API_KEY='' INQUIRY_NOTIFY_TO='' INQUIRY_NOTIFY_FROM='' WRANGLER_SEND_METRICS=false pnpm test:int`. It covers access controls, migration preservation, library-level inquiry handling with mocked provider responses, and repeated placeholder seeding. The seed function was exercised; the standalone seed CLI and its refusal branch were only inspected. Wrangler JSONC parsing and `git diff --check` passed. `test.env` remained unchanged.

## Remaining limits

There is no rate limiting beyond Turnstile. The size guard relies on Content-Length and does not independently bound the consumed body when that header is absent or inaccurate. Origin validation compares host and port rather than the full origin. Notification failures are only logged; there is no retry queue or delivery-status record.

There are no configured staging resources in the checked-in Wrangler configuration. Localization remains undecided. The project detail page is still missing. Real Turnstile verification, real Resend delivery, deployed Worker environment injection, and browser draft preview remain unverified. These local checks do not establish production readiness.
