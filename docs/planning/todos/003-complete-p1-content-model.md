---
status: complete
priority: p1
issue_id: "003"
tags: [payload, collections, access, migrations]
dependencies: []
---

# Implement the first content model

## Feature playbook

1. `how` over the affected subsystem.
2. `architect` for parallel design exploration.
3. Write the throughput checkpoint as four todo items.
4. Delegate code-writing to a subagent using your configured feature model with a specific scope.
5. Verify on the matching surface.
6. Rebase into small, ordered commits. Stack follow-ups.
7. If the design is contested, `interrogate` before shipping.
8. Run **Opening a PR**.

The proposed design was presented in the previous turn and the user authorized implementation. Execute design and code sequentially in the main thread per the user's AGENTS mapping. No rebase is necessary on this local branch. PR creation and pushing are outside the request.

## Throughput checkpoint

- Blocking first steps. Commit the verified baseline independently, then record the existing research.
- Independent workstreams. n/a: schema, generated types, migrations, and access tests depend on each other.
- Shared mutable state. Use disposable test bindings, explicit migrations, and one owner of the schema and lockfile.
- Smallest safe decomposition. One implementation owner keeps access and publication rules consistent across collections, blocks, and globals.

## Problem Statement

Implement Users, Sites, Projects, Media, and Inquiries plus Profile and DeveloperHomepage. Keep public reads limited to published editorial content. Keep inquiries and editorial evidence private. Store typed feature-video blocks in project rich text. Leave future writing, photo series, and testimonials out until their content and scope are defined.

## Architecture decision

Choose domain collections plus curated globals over one generic Pages collection. Share small access and media-field helpers. Use Payload's normal BlocksFeature rather than custom Lexical nodes. Use D1 migrations rather than implicit schema push. Do not add multi-tenant roles.

## Acceptance criteria

- [x] Drafts and versions are inaccessible to anonymous readers, including draft query parameters.
- [x] Anonymous readers cannot manage accounts or read or create inquiries.
- [x] Published projects omit private evidence and permission notes.
- [x] Media relationships validate asset types on the server.
- [x] Incomplete drafts save, while incomplete feature videos cannot publish.
- [x] Profile and homepage published content survives later draft edits without leaking drafts.
- [x] A fresh local D1 database migrates successfully and retains existing baseline content on upgrade.
- [x] Types, integration tests, lint, and the Worker build pass.
- [x] Changes are committed by purpose, without deploying or pushing.

## Work log

2026-11-04. Rechecked the baseline compiler and API test. Committed baseline repair and existing research separately. Inspected v3 access and draft implementations directly, because global draft reads need real access constraints as well as version restrictions.

Implemented five collections, two globals, and five project-editor block types. Kept Stream, testimonials, writing, photography series, the public contact endpoint, and the public renderer outside this first model. Generated the admin import map and TypeScript types.

The upgrade fixture exposed relationship loss from a generated media-table rebuild. Retained the original required description column and changed the media additions to an additive migration. Ten integration tests now pass, including media and relationship preservation. Payload's migration command also passed against a fresh disposable D1 database.

The final TypeScript check and full Next.js/OpenNext build pass. Targeted lint has zero errors and one pre-existing warning for the logger's any assertion. The generated Worker has dependency typeof-null warnings. No dependency code was patched.

Verified REST reads and writes against the compiled Worker with separate temporary local D1 and R2 state. Anonymous account, inquiry, and version access returns 403. Draft projects remain hidden. Published projects omit private notes. Uploaded an image and created a private lead. Deleted all disposable records and stopped the Worker.

Reviewed the implementation, diff whitespace, and local documentation links. Commit addb21f contains the content model, migration, generated artifacts, and tests. The final documentation commit records scope and verification. No push, production deployment, or migration of an existing database was performed.
