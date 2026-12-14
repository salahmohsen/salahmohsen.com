# CILAS reuse and Cloudflare architecture

Research date: 2026-11-04. This is a proposed architecture, not a deployment verification.

## Overview

Keep one Payload CMS and one initial Next.js application on Cloudflare Workers. Use the current D1 and R2 direction as the starting point. Add only the content types needed for the developer portfolio. Reserve explicit website identity for future writing and photography.

Do not copy the complete CILAS application. It has institutional roles, enrollment, private community content, search infrastructure, and PostgreSQL-specific operations that this portfolio does not need.

## Local baseline

The issues in this section describe the original research snapshot. They were subsequently repaired with user authorization. See [baseline repair and verification](./09-baseline-verification.md) for current local results. Deployment remains unverified.

The target checkout was at `96de597`. CILAS was at `ed2ec80d`. Both tracked working trees were clean when inspected. Neither repository was modified outside this project's docs folder.

The target package manifest pins Payload and its CMS packages to 3.82.1, Next.js to 16.4.2, and React to 19.3.1. The installed OpenNext adapter is 1.20.16, resolved from the manifest's broader range.

The target already has a D1 adapter, an R2 binding, a Cloudflare logger, Workers compatibility flags, and the generated Payload admin routes. Wrangler resource names remain placeholders in the inspected file. Actual production bindings and deployment state were not checked.

## Resolve these baseline issues before implementation

A read-only TypeScript check, `pnpm exec tsc --noEmit --incremental false`, exited with code 2 and reported:

- `storage` is not a valid Payload v3 Config property in `src/payload.config.ts`.
- `generatePayloadViewport` is not exported by the installed `@payloadcms/next/layouts` package.
- Three side-effect imports of `@payloadcms/next/css` lack module declarations under the current type-checking configuration.

The installed R2 declaration returns a Payload `Plugin`. Payload v3 declares `plugins`, not top-level `storage`. The current online main-branch docs include v4 examples. This is a concrete version-mixing problem, not evidence that R2 itself is unsupported.

The installed OpenNext peer range is `>=15.5.29 <16 || >=16.4.5`. The pinned Next.js 16.4.2 falls outside it. This is an observed compatibility mismatch. It is not a measured runtime failure.

Proposed first implementation task: choose a supported v3 package set, align the generated routes and storage registration with that set, address the stylesheet declarations, and pass type checking and a Worker preview build. Do not resolve this by introducing v4 APIs into a v3 app.

## CILAS patterns to reuse

| Pattern                                                             | Local evidence                                                                                                                                   | What belongs here                                                                              | Cloudflare adaptation                                                                                                                      |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Collections, fields, blocks, and helpers have separate ownership.   | [Payload config](/Users/salah/Developer/cilas/src/payload.config.ts), `src/collections`, `src/blocks`, `src/fields`.                             | Keep CMS configuration small and content models explicit.                                      | Retain D1 rather than the PostgreSQL adapter.                                                                                              |
| Field-specific Lexical features register typed blocks.              | [Article editor](/Users/salah/Developer/cilas/src/lexical/article-body.ts), [Gallery block](/Users/salah/Developer/cilas/src/blocks/gallery.ts). | A project editor with a dedicated feature-video block and a small supporting block set.        | Use v3-supported BlocksFeature and generated types.                                                                                        |
| Drafts, autosave, and preview are part of editorial workflows.      | [Articles collection](/Users/salah/Developer/cilas/src/collections/Articles.ts).                                                                 | Draft projects, preview, publish, and revision history.                                        | Measure D1 storage and version growth. Keep the role model small.                                                                          |
| Preview authenticates the editor and constrains the document query. | [Preview route](</Users/salah/Developer/cilas/src/app/(frontend)/api/preview/route.ts>).                                                         | Authenticate, authorize the document, and construct the destination from trusted content.      | Keep previews uncached and test cookies on the actual admin and public hosts.                                                              |
| Public content and sensitive uploads have different boundaries.     | [Payload storage configuration](/Users/salah/Developer/cilas/src/payload.config.ts).                                                             | Distinguish public project assets from inquiry data and private originals.                     | Do not assume a public R2 URL honors CMS access rules. Separate public and private storage policies.                                       |
| Media records retain descriptions and presentation metadata.        | [Media collection](/Users/salah/Developer/cilas/src/collections/Media.ts), [media helpers](/Users/salah/Developer/cilas/src/lib/media-image.ts). | Alt text, captions, dimensions, and explicit focal metadata where supported.                   | CILAS uses native Sharp. The target disables crop and focal controls. Plan Cloudflare Images or pre-generated derivatives.                 |
| SEO defaults and canonical path generation share domain knowledge.  | [SEO helpers](/Users/salah/Developer/cilas/src/lib/seo.ts).                                                                                      | Project titles, descriptions, social images, canonical URLs, and sitemap entries.              | Include website identity in URL resolution. Do not copy CILAS's route names.                                                               |
| Change hooks invalidate affected listing and detail pages.          | [Event revalidation](/Users/salah/Developer/cilas/src/lib/revalidate-events.ts).                                                                 | Invalidate the current and previous slug, homepage cards, metadata, and sitemap when relevant. | Configure OpenNext cache storage first and verify invalidation in Workers. Do not copy silent exception handling as the production policy. |
| Form protection applies at the server boundary.                     | [Spam check](/Users/salah/Developer/cilas/src/forms/spam-check.ts).                                                                              | Validate every inquiry write and keep submissions private.                                     | A new Local API endpoint needs its own spam check because CILAS deliberately skips Local API requests in that hook.                        |
| Arc components are source-owned and narrowly customized.            | `src/components/arc` and its CSS modules.                                                                                                        | Reuse conventions for tokens, imports, and composition.                                        | Use current Arc source and license terms. Avoid copying unrelated application blocks.                                                      |

## Leave out of the first release

Do not bring over Typesense, private Spaces, enrollment rules, multiple community roles, Postgres outboxes, Docker services, Dokploy build scripts, institutional review queues, or archive-import machinery. Add search only when content volume and a real visitor need justify it.

Reuse the principle of explicit migrations. Do not copy SQL or PostgreSQL locking assumptions into D1. The [D1 adapter source](https://github.com/payloadcms/payload/tree/v3.82.1/packages/db-d1-sqlite) is the version-specific starting point. [D1 platform limits](https://developers.cloudflare.com/d1/platform/limits/) should inform query size, version retention, and backup planning.

## Three websites, one CMS

These are three content identities owned by one person, not three unrelated customer tenants. A multi-tenant plugin is unnecessary for the first release.

Use a stable website key with values `developer`, `personal`, and `photography`. Resolve known hosts through a server-owned allowlist. Only `salahmohsen.com` is confirmed. Subdomains for the other two are proposals, not agreed domains.

| Content       | Proposed shape                                                                                                 | Release                |
| ------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Users         | Owner-admin authentication. Add an editor role only when another person edits.                                 | First                  |
| Site settings | One controlled settings entry per website key, with brand, host, navigation, metadata, and contact references. | Developer first        |
| Projects      | Developer case studies with structured summary and Lexical body.                                               | First                  |
| Media         | Public images, posters, and short optimized demos with explicit usage metadata.                                | First                  |
| Inquiries     | Private submissions with minimal contact and project information.                                              | First                  |
| Testimonials  | Approved quotation, attribution, permission record, and project relationship.                                  | Only with real content |
| Posts         | Writing with a website key if personal and professional articles will share a collection.                      | Later                  |
| Photo series  | Ordered images, captions, rights, and narrative for the photography website.                                   | Later                  |

Avoid adding a site field to domain-specific collections without need. Projects are developer-only initially. Shared settings and future shared posts need explicit site identity. If a collection later spans sites, enforce its site filter on the server and on public APIs, not just in navigation.

Unknown hosts must not select another site's content. Include website, locale when present, publication state, and content identity in cache keys. Derive canonical URLs from trusted settings. Preview authentication remains separate from site selection.

## Runtime and storage

Use OpenNext to run the Next.js application on Workers. Cloudflare bindings supply D1 and R2. The [OpenNext binding documentation](https://opennext.js.org/cloudflare/bindings) distinguishes local and remote resources. The checked-in `remote: true` D1 setting means local-development isolation must be reviewed before any migration or seed command.

Use separate local, staging, and production data resources. Never treat `NODE_ENV=production` as sufficient evidence of the intended database target. The existing deployment script performs remote database work, so implementation checks must avoid invoking it against live data by accident.

Keep published project assets public only when their publication policy permits it. Store inquiries as private data. Draft database access does not make an already public asset private. Client-confidential recordings need restricted storage or should never be uploaded.

For image delivery, choose Cloudflare Images or precomputed responsive variants. The [OpenNext image guide](https://opennext.js.org/cloudflare/howtos/image) describes its Images integration. Image delivery optimization and upload-time Sharp processing are different concerns.

For caching, start with a documented OpenNext configuration and a small number of cache keys. The checked-in `defineCloudflareConfig({})` does not prove durable caching or invalidation. Follow the [OpenNext caching guide](https://opennext.js.org/cloudflare/caching), then verify edit, publish, unpublish, rename, and delete behavior on staging.

## v4 readiness

The [official release list](https://github.com/payloadcms/payload/releases) showed v4 prereleases and stable v3 releases at research time. Stay on a supported v3 release until v4 and the required adapters and plugins meet this project's acceptance checks.

The [v4 migration guide](https://payloadcms.com/docs/beta/migration-guide/v4) already identifies storage registration changes, a separate Sharp transformer, and image sizes becoming variants. It provides a D1 migration to preserve existing size metadata. Generic drop-and-add migrations can lose that metadata. These details are provisional until the final release.

Prepare by keeping stable block slugs, generated types, versioned migrations, exportable content, and limited admin customization. Do not write a speculative compatibility layer. Rehearse the actual upgrade on a database and asset copy, compare content and URLs, verify previews and media, and retain a tested recovery path before changing production.
