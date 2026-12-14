# Project editor and feature video block

Research date: 2026-11-04. This is an editorial and behavior specification. No schema or player was implemented.

## Project page

Use a `projects` collection with a structured summary and a Lexical body. Keep information needed by cards and metadata outside the rich-text document. Keep the case-study narrative inside it.

| Project field                        | Purpose                                                          |
| ------------------------------------ | ---------------------------------------------------------------- |
| Title and stable slug                | Public identity and permanent project URL.                       |
| Short summary                        | A plain-language problem and contribution statement for cards.   |
| Client and permission notes          | Public client attribution and private publication approval.      |
| Engagement type                      | Freelance, employment, collaboration, or personal project.       |
| Role and collaborators               | Distinguish your responsibilities from the team's work.          |
| Date or year                         | Place the work in context without inventing exact dates.         |
| Cover and optional preview clip      | Selected-work presentation.                                      |
| Services and selected technologies   | Small curated lists, not an imported dependency manifest.        |
| Outcomes                             | Verifiable results with source notes and publication permission. |
| Live URL and optional repository URL | Only valid, publishable links.                                   |
| Featured order                       | Controlled homepage selection.                                   |
| Body                                 | Lexical narrative containing the blocks below.                   |
| SEO overrides                        | Title, description, and share image.                             |
| Drafts and versions                  | Preview and publishing workflow.                                 |

Private notes require field access rules. Hiding a field in the admin UI does not make it private through the API. Never include unpublished client notes in the public project response.

## Narrative template

Open with what the project is, who it is for, and what you did. Show the strongest product moment early. Explain the problem, constraints, design and engineering decisions, selected feature demonstrations, and evidenced results. Close with relevant lessons and a project inquiry action.

Proposed launch studies are CILAS, one permission-cleared commercial product, and optionally DEVSTACK. Verify the current DEVSTACK naming before publication because the current portfolio also calls it Dev-Hub.

CILAS is a strong first study because it can show public pages, bilingual behavior, CMS editing, and private community boundaries. Record only disposable or approved data. Do not expose member details or private production content.

## Block set

Start with Feature video, Image, Gallery, Callout, and a simple text-and-media layout. Add Outcome or Testimonial blocks only when real evidence exists. Keep the same block schema reusable by the editor and renderer.

The [Payload Lexical block documentation](https://github.com/payloadcms/payload/blob/v3.82.1/docs/rich-text/blocks.mdx) describes using Payload blocks through `BlocksFeature`. Register the block in the project body's editor rather than enabling every custom block in every rich-text field.

The frontend needs a matching converter keyed by the stable block slug. [Payload's JSX conversion reference](https://github.com/payloadcms/payload/blob/main/docs/rich-text/converting-jsx.mdx) describes that mapping. Verify the API against installed v3 types because main-branch examples may target v4.

## Feature video data shape

Use the stable slug `featureVideo` and a generated `FeatureVideoBlock` interface. Model the source as one selected provider with exactly one valid reference. Do not accept arbitrary embed HTML.

| Field                         | Proposed rule                                                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Feature title                 | Required, short, unique enough to label the playback controls.                                                     |
| Explanation                   | Required plain-language account of the feature and why it matters.                                                 |
| Provider                      | Required selection of `r2` or `stream`.                                                                            |
| Video asset                   | Required upload relationship for R2. Must reference a supported video MIME type.                                   |
| Stream asset                  | Required managed video relationship for Stream. Store the provider ID and readiness metadata, not raw iframe HTML. |
| Poster                        | Required image relationship. Must represent the actual feature.                                                    |
| Mobile source or framing      | Optional dedicated clip or framing choice. Preserve legibility instead of shrinking an entire dashboard.           |
| Display aspect ratio          | Controlled choice such as widescreen, portrait, or source ratio. Reserve the layout before playback.               |
| Playback mode                 | `autoplayWhenVisible` or `clickToPlay`. Default to autoplay when visible.                                          |
| Loop                          | Default true for short demonstrations, with a persistent pause control.                                            |
| Captions and text alternative | Caption track where speech or meaningful audio exists. Text description for information conveyed visually.         |
| Presentation                  | A small set such as plain, browser frame, or device frame. Frames are visual only.                                 |

For the initial R2 path, require an optimized MP4 rendition and permit an optional WebM rendition. Store codec and media metadata outside the prose when known. Proposed editorial targets are 8 to 20 seconds and roughly 1 to 4 MB per short demo. These are starting budgets, not platform limits or measured guarantees.

On the server, validate provider exclusivity, referenced MIME types, media dimensions where available, and publication readiness. Admin conditional fields help editing but do not enforce the API contract. Drafts may remain incomplete. Publishing must fail with a useful field error if the required source or poster is missing.

Keep autoplay audio muted as a renderer rule. Do not expose a CMS toggle that can unexpectedly enable sound on entry.

## Playback behavior

1. Render a meaningful poster, dimensions, title, explanation, and playback control in the initial content.
2. Avoid loading every case-study video at page entry. Attach or request the selected source near its viewport position.
3. Attempt muted inline playback only when the clip is sufficiently visible, the tab is visible, and the visitor has not paused it.
4. If the visitor asks for reduced motion, retain the poster and explicit play action. If a supported data-saving signal is active, use click-to-play.
5. Handle a rejected `play()` attempt as an ordinary browser state. Keep the poster and play button usable.
6. Pause offscreen and when the tab becomes hidden. Do not automatically undo the visitor's manual pause on re-entry.
7. Announce a useful playback error and provide the feature explanation if the source fails.

The [MDN autoplay guide](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Autoplay) explains browser blocking and muted playback. Autoplay is a request to the browser, never a guarantee. Inline playback, muted state, and explicit fallback are part of this block's contract.

Suggested player states are poster, ready, playing automatically, playing by user action, paused by user, paused by visibility, blocked, and failed. Preserve the distinction between a user pause and an automatic visibility pause. Reduced motion prevents automatic starting but does not prevent a visitor from choosing to play.

## R2 and Stream

| Choice                | Strength                                                                       | Work it leaves to this project                                                                                     | Recommendation                                                                  |
| --------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| Optimized clips in R2 | Fits the existing storage direction and short native video clips.              | Encode videos beforehand, generate posters, provide suitable renditions, and verify media headers and byte ranges. | First release for a small, curated demo library.                                |
| Cloudflare Stream     | Managed video processing and delivery with its own player and upload workflow. | Add asset ingestion, readiness checks, webhook verification, player integration, and billing review.               | Use when longer recordings, many variants, or editorial convenience justify it. |

R2 is object storage. Do not assume uploading a video creates adaptive renditions. Encoding happens outside the request-handling Worker for the R2 path. Validate a complete encode, upload, publish, and playback workflow on staging.

The [Stream player guide](https://developers.cloudflare.com/stream/viewing-videos/using-the-stream-player/) documents managed playback. The [direct-upload documentation](https://developers.cloudflare.com/stream/uploading-videos/direct-creator-uploads/) supports browser uploads without exposing the account API token. Check processing readiness before publishing and validate server-side completion rather than trusting a client callback.

If uploading directly to R2, use the installed Payload adapter's supported client-upload mechanism where suitable. Its v3 declaration exposes `clientUploads`. [R2 presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/) are an alternative mechanism, not a complete CMS integration by themselves. Authorize upload intent, constrain type and size, and reconcile the asset record after upload.

Provider credentials remain server-side. Public feature demos do not need viewer authentication. Confidential videos need a different storage and delivery policy. A private CMS record cannot protect an independently public video URL.

## Editor experience

An editor inserts Feature video from the block picker, enters a feature title and explanation, selects a video and poster, chooses framing, and previews the result. Show duration, file size, processing readiness, and a small poster in the block summary when available.

Do not autoplay clips inside every collapsed editor block. Add controls for an intentional editor preview. Make invalid assets and incomplete processing visible before publication. Keep field names about the work, not storage infrastructure, wherever the provider distinction can be hidden in the media library.

## Acceptance checks for implementation

- An editor inserts, reorders, duplicates, saves, and reloads the block without losing content.
- Anonymous public reads exclude draft projects and private editorial notes.
- Publication rejects an incomplete source, missing poster, or unready Stream asset.
- A deleted or inaccessible media reference produces a useful fallback rather than a broken page.
- The initial rendered page contains the description and reserved media space.
- Autoplay works when the browser permits it and has a usable fallback when it does not.
- Manual pause persists while the user reads the page and scrolls away and back.
- Reduced motion prevents automatic playback and retains explicit playback.
- Keyboard users can play and pause, and controls announce their name and state.
- Voice and meaningful audio have captions. The feature remains understandable from accompanying text.
- No more than the intended visible demo decodes automatically.
- iOS Safari and Android Chrome preserve inline playback and usable page scrolling.
- Renaming, unpublishing, and replacing media update listings, detail pages, and posters after cache invalidation.
