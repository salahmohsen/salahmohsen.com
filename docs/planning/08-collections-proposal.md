# Collections proposal

This document records the original proposal. The first-release collections and globals were subsequently implemented with user authorization. See [implementation details and verification](./10-collections-implementation.md) for the delivered scope. Personal writing, photography series, and testimonials remain later work.

## Organizing decision

Model repeatable content as collections. Model one owned, curated document as a global. Give each of the three websites an identity, but do not add tenant memberships, per-tenant roles, or public user accounts.

The Model the Domain principle changes the structure here. Projects, writing, and photo series have different editorial needs, so they should not become one generic content collection with many conditional fields.

## First release collections

| Collection  | What you manage                                                                                                                                         | Important boundaries                                                                                                                                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`     | Your CMS login.                                                                                                                                         | No public signup requirement. Only you manage accounts initially.                                                                                                                                                       |
| `sites`     | Three controlled entries, developer, personal, and photography. Each has its identity, canonical domain, navigation, default metadata, and share image. | Stable unique site key. Domains must match the application's allowlist. Creating an arbitrary Sites record does not publish a new website.                                                                              |
| `projects`  | Case studies, project cards, client attribution, your role, selected technologies, outcomes, and live links.                                            | Drafts and versions. Public readers see published material only. Private approval and evidence notes require field access rules.                                                                                        |
| `media`     | Public project images, posters, demonstration videos, and public documents such as a resume.                                                            | Alt text belongs to meaningful images. Captions, credits, rights, dimensions, and video metadata belong to the appropriate asset type. Private originals and confidential files do not belong in a public media bucket. |
| `inquiries` | Incoming project requests and your follow-up status.                                                                                                    | Visitors submit through a validated server endpoint. Public collection creation is disabled. No public read, update, delete, or enumeration.                                                                            |

Add `testimonials` when you have approved quotes. It should hold the quotation, person, role, company, optional portrait, project relationship, and publication approval. A relationship lets you reuse the same approved quote on the homepage and the matching project page.

Projects belong to the developer website initially. Do not add a site selector to every project or upload merely for symmetry. Add relationships where the content can really span websites. The `sites` collection is a settings registry, not a security boundary.

## Globals

Use a `profile` global for your shared identity. It holds your name, portrait, short biography, public contact details, location or time zone if you want it shown, social links, and resume relationship. Each website may use different biography wording in its own content without copying your whole profile.

Use a `developerHomepage` global for the developer homepage's editorial choices. It holds the headline, introduction, primary CTA, selected project relationships and order, service summaries, selected testimonials, availability wording, and contact introduction. Enable a draft workflow for the curated page too.

Keep services as a small structured array in this global at first. A `services` collection becomes useful when each service gets a dedicated page, repeated detailed content, or its own editorial workflow. Avoid it while the content is just three short cards.

Keep employment experience as an optional structured section of the developer profile or homepage. Do not build separate employers, roles, and skills collections to reproduce a resume unless the publishing workflow needs them.

## Projects and blocks

Keep the project title, slug, summary, cover, role, client, year, featured state, links, and SEO outside the rich text. They support listings and previews without parsing the narrative.

Use a Lexical body for the case study. Begin with a small block set: Feature video, Image, Gallery, Callout, and text beside media. The Feature video block is embedded content inside the project. It is not a separate collection. Its uploaded assets belong to `media`, so they can be replaced and referenced without duplicating files.

The block contract is in [the project editor plan](./06-project-editor-video.md). Schema, renderer, generated types, and publication validation must share the same stable block slugs.

## Inquiries and lead handling

Required visitor fields are name, email, and a short project description. Optional fields may include company, desired work, timing, and budget range. Do not make an exhaustive brief a condition of first contact.

Store the source site, optional originating project, submission time, and a simple status such as new, contacted, qualified, closed, or spam. Status is your internal workflow and must not be accepted from anonymous input.

Validate on the server, apply abuse controls, store the inquiry, and treat notification delivery as a separate outcome. A failed notification must not erase a stored lead or show a false submission failure that invites duplicate messages. Set a reasonable retention policy once the actual contact process is agreed.

## Later content

Add `posts` for personal writing. Fields include title, slug, excerpt, cover, body, publication date, metadata, and drafts. If professional writing also belongs on the developer site, add a clear site relationship and unique site-plus-slug behavior. Shared writing should have a deliberate canonical policy rather than accidentally publish duplicate pages.

Add `photoSeries` for photography. A series has a title, short narrative, ordered media relationships, captions, location when appropriate, and publication date. Individual image metadata remains on the media record. Add a separate `photographs` collection only if individual photographs need their own pages, editions, detailed EXIF curation, or sale-related metadata.

Add `topics` when the published writing benefits from real taxonomy. Do not introduce separate categories and tags just because a starter template includes both.

If private photo originals are retained, use a separate restricted asset model and bucket policy. Public derivatives and private originals have different access requirements.

## Why this fits the goal

The homepage curates your strongest evidence instead of automatically dumping every project. Projects support detailed feature demonstrations. Inquiries preserve the contact opportunity. Shared site settings and profile data leave room for the other websites without forcing their content into developer case studies.

## Decisions for discussion

The first question is whether you want professional articles on the developer website, or whether all writing belongs on the personal site. That determines whether Posts needs a site relationship from its introduction.

The next questions are whether photography needs individual photo pages and whether you need another editor. Neither requires an early multi-tenant architecture.

## Sources

The [Payload v3 collections documentation](https://github.com/payloadcms/payload/blob/v3.82.0/docs/configuration/collections.mdx), [globals documentation](https://github.com/payloadcms/payload/blob/v3.82.0/docs/configuration/globals.mdx), and [Lexical block documentation](https://github.com/payloadcms/payload/blob/v3.82.0/docs/rich-text/blocks.mdx) describe the underlying CMS mechanisms. The collection names and scope above are project-specific recommendations.
