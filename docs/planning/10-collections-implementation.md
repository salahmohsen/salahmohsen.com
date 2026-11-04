# First content model implementation

Implemented locally on 2026-11-04. No production deployment or production migration was performed.

## Content available in the CMS

The CMS now registers Users, Media, Sites, Projects, and Inquiries. Profile and Developer homepage are globals.

Projects have a title, permanent slug, summary, role, engagement type, client attribution, year, cover, optional preview video, services, selected technologies, outcomes, live links, rich-text body, private editorial notes, and SEO overrides.

The project editor supports Feature video, Image, Gallery, Callout, and Text beside media blocks. Feature video stores a video asset, poster, explanation, optional mobile video, autoplay preference, loop preference, presentation, and transcript. This is the CMS schema and editor integration. The public page renderer and playback controller are not implemented in this change.

The first media path uses the existing R2 adapter. Stream ingestion is deferred until a working managed-video workflow is needed. Media accepts selected image formats, MP4, WebM, and PDF. Every asset retains the original required description field. Captions, credits, source links, rights information, and duration metadata are available. Media and its metadata are public. Confidential originals do not belong here.

Sites has three unique identity choices, developer, personal, and photography. Only published, enabled entries are publicly readable. An enabled site needs a canonical domain before publication. The identity cannot be changed through normal updates. These records do not configure DNS or request routing.

Profile manages the shared name, biography, portrait, contact email, location, time zone, social links, and resume. Developer homepage curates positioning, selected-project order, services, experience, availability, contact introduction, and metadata.

Inquiries stores name, email, message, optional company, desired service, timing, budget, source site and project, follow-up status, and private notes. Only authenticated CMS users can manage it. A public submission endpoint, spam protection, email notification, and visitor-facing form remain future work.

No testimonials, blog posts, photography series, or extra user roles were added. These follow the earlier release boundaries.

## Access and publication

Users are trusted CMS administrators in this single-owner model. There is no public account-creation flow beyond Payload's initial owner registration. New nonadministrator roles require a separate access design.

Anonymous readers can read published projects and globals. Draft reads cannot reveal unpublished content. Project editorial notes are excluded at field level. Version history and write operations require authentication. Public relationship population does not expose draft projects through a published homepage.

Upload relationships filter the admin choices and validate the referenced media type on the server. A video cannot be used as a project cover. Feature videos may be incomplete in drafts but need a title, explanation, video, and image poster before publication.

Local API consumers must pass `overrideAccess: false` for user-facing operations. Payload's default Local API access bypass remains intended for trusted system code.

## Migration

The new migration is `20261104_140452_portfolio_collections`. The existing initial migration remains unchanged. Automatic schema push is disabled, so schema changes require explicit migrations.

The final upgrade adds media columns without rebuilding its table. A local upgrade test starts with an original media record and a locked-document relationship, applies the new migration, and checks that the record and link remain intact. The test caught a cascading deletion in the earlier generated table-rebuild approach. That approach was removed before commit.

Migrations were also executed successfully through Payload's actual migration command on disposable local D1 bindings. The verification command used `NODE_ENV=test` and `CLOUDFLARE_ENV=local`, which selects nonpersistent test bindings. It did not migrate the user's persistent local database or a remote database.

For normal local development, set a local Payload secret and use the existing named local environment:

```sh
CLOUDFLARE_ENV=local pnpm payload migrate
CLOUDFLARE_ENV=local pnpm dev
```

Use a database whose migration history matches this repository. If old local state came from automatic schema push, reconcile its history or use fresh local state before running migrations. Do not run the deployment script to initialize local development.

## Verification

TypeScript checks passed. The ten API integration tests passed against disposable D1 and R2 bindings. They exercise the original-schema upgrade, account and inquiry restrictions, drafts, versions, field privacy, site identities, URL validation, video publication, media type checks, and global relationship reads.

The full OpenNext build passed and produced `.open-next/worker.js`. Targeted ESLint passed with zero errors and the existing logger `any` warning. The bundler also reported upstream `typeof null` warnings. Neither was hidden or patched in dependency code.

The compiled Worker was then started against separate disposable local D1 and R2 state. REST checks confirmed:

- Anonymous users, inquiry, and project-version requests returned 403.
- Initial owner registration worked.
- An authenticated image upload succeeded.
- A draft project stayed absent from anonymous draft-enabled queries.
- A published project was readable and omitted its private editorial notes.
- An authenticated inquiry could be stored and remained inaccessible anonymously.

Disposable records were deleted and the Worker stopped after verification. No browser interaction, device testing, public portfolio rendering, or production readiness is claimed.

## Implementation principles

Model the Domain kept repeatable project and inquiry records separate from curated singleton content. Boundary Discipline put authorization and media validation at Payload's collection and field boundaries. Sequence Work into Verifiable Units separated baseline repair, prior research, and the verified content implementation into purpose-based commits.
