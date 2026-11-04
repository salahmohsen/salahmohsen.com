# Release plan and open decisions

Research date: 2026-11-04. This session is planning only. The phases below describe future implementation work, not work performed now.

## Confirmed decisions

- Payload CMS v3 is the starting version. Upgrade to v4 after it is ready and verified for this stack.
- One CMS eventually manages developer, personal writing, and photography websites.
- The developer website launches first at salahmohsen.com.
- Freelance clients are the primary audience.
- Arc is the main component library, including eligible Pro components.
- Motion is part of the identity and must work on mobile.
- Project pages contain editable feature-video blocks with autoplay behavior and user controls.
- Research and planning documents stay beneath docs.

## Recommended release scope

Launch a home page, selected-work listing if needed, two strong project pages, an about section or page, and a project inquiry flow. Treat services as clear homepage content before committing to separate service pages.

Use CILAS as the first case study if its public material and permissions are suitable. Choose one commercial project that represents the freelance work you want next. DEVSTACK can be a third study if it contributes a different kind of proof.

Do not make personal writing, a full photography archive, site search, public accounts, comments, scheduling integration, or a 3D world release requirements.

## Phase 1. Establish a working v3 and Worker baseline

Local compatibility repair, production and Worker builds, the existing API integration test, and a local authentication and upload cycle now pass. See [baseline verification](./09-baseline-verification.md). Real staging resource configuration, deployment, and remote verification remain future work.

Align Payload, Next.js, and OpenNext versions and the generated admin routes. Resolve the observed storage-registration and import errors. Review local versus remote D1 bindings before running any migration. Configure isolated staging data and asset resources.

Exit evidence is a clean type check, a successful production artifact build, a working Worker preview, an authenticated admin, and a disposable upload/read/delete cycle on staging. Verify the actual environment target. A successful Node development server is insufficient.

## Phase 2. Define the offer and prepare the evidence

Choose the client segment, the projects you want to take on, and the work you can publish. Write the first two case studies before designing every section. Collect approved screenshots, short feature clips, outcomes, and testimonials.

Exit evidence is a content inventory with a publication decision for every asset and claim. Do not use invented performance figures or sample client logos.

## Phase 3. Select the visual direction

Compare an editorial case-study direction and a more expressive product-demo direction using the same real content. Review a desktop hero, a narrow hero, a project card, and a case-study section. Include reduced-motion states in the comparison.

Select typography, palette, layout, and one signature interaction. Evaluate relevant Arc Pro source before promising a specific effect. Keep normal project links and a clear inquiry action in both directions.

Exit evidence is an agreed visual system and mobile behavior specification. A prototype belongs to a later authorized design or implementation session, not this planning session.

## Phase 4. Build the editorial model

Add projects, controlled site settings, public media, and private inquiries. Configure the small project-body block set and secure draft previews. Build Feature video using the specification in [the editor plan](./06-project-editor-video.md).

Exit evidence is an editor creating and publishing a complete project, plus negative checks for anonymous draft reads, private notes, and unauthorized inquiry access. Use disposable D1 data and real asset storage for the integration checks.

## Phase 5. Build the public portfolio

Compose the selected Arc components, real project content, responsive media, and motion. Keep the narrative server rendered. Implement the inquiry handler and the required failure states. Add metadata, canonical URLs, sitemap entries, and redirects for preserved old URLs.

Exit evidence is the complete visitor route from landing to understanding your work to submitting an inquiry. Verify it on a narrow screen with keyboard and reduced motion, as well as desktop.

## Phase 6. Verify delivery and publish deliberately

Verify public and private boundaries, cache invalidation, image delivery, video fallbacks, link integrity, and storage recovery. Test representative iOS and Android devices. Record performance conditions and results. Exercise the actual notification and inquiry storage path with test messages.

Set analytics up to distinguish inquiry intent from a successful stored message and a manually qualified lead. Keep personal information out of event payloads. Verify production metadata and redirects in staging first.

Deployment is a separate future action requiring authorization. This plan does not deploy or change the current portfolio.

## Phase 7. Add the other identities and revisit v4

Choose personal and photography hosts and designs after the developer release. Reuse CMS infrastructure, media metadata, shared primitives, and operational checks. Give each site its own content hierarchy, canonicals, navigation, and caching identity.

Writing should optimize for reading. Photography should optimize for images, sequence, captions, and rights. Sharing one CMS does not require sharing one page design.

Treat the v4 upgrade as its own rehearsal against copied data. Recheck official release status and plugin support at that time. Compare content, media metadata, previews, and published routes before cutover.

## Product decisions still open

These do not block the research but should be settled before final branding and copy:

1. Which freelance projects should dominate the offer: CMS websites, product interfaces, dashboards, or a narrower combination?
2. Which commercial projects, client names, recordings, and testimonials may be published?
3. Should the developer portfolio launch in English only or in both English and Arabic?
4. Which names and hosts should the personal and photography sites use?
5. Should clients begin with a short form and email, or is a booking route already part of your process?
6. Which availability and response expectations can you maintain accurately?

Working defaults are an English-first developer release, a short inquiry form with direct email, two strong project studies, and R2-hosted optimized demonstration clips. These are recommendations, not decisions already made by you.

## Research limitations

The current portfolio received a desktop and narrow-browser content inspection, not a full device audit. Awwwards entries were read individually, but most referenced live sites were not behavior-tested. Arc Pro catalog access was public. Gated Pro implementation source was not inspected.

The original research was planning only. A later user instruction authorized the baseline repair. See the verification document for those changes. No production Cloudflare account resources were inspected, and no deployments, commits, or pushes were performed.
