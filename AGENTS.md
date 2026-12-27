<!-- intent-skills:start -->

## Skill Loading

Use the repository’s installed Intent. If it is unavailable, report the missing dependency instead of downloading a replacement.
Before editing files for a substantial task:

- Run `pnpm exec intent list` from the workspace root to see available local skills.
- If a listed skill matches the task, run `pnpm exec intent load <package>#<skill>` before changing files.
- Use the loaded `SKILL.md` guidance while making the change.
- Monorepos: when working across packages, run the skill check from the workspace root and prefer the local skill for the package being changed.
- Multiple matches: prefer the most specific local skill for the package or concern you are changing; load additional skills only when the task spans multiple packages or concerns.

<!-- intent-skills:end -->

## Start here

1. Run `pnpm agents:setup` before your first edit in any checkout or worktree. It installs what is missing and checks the agent hooks; `pnpm agents:doctor` checks without changing anything.
2. Read [.agents/architecture.md](.agents/architecture.md) before adding or moving a file. Every area of the system is a module in `src/modules/<name>/`; to add one, run `pnpm new:module <name>` and follow `.agents/skills/new-module/SKILL.md`.
3. After each file you edit, run `pnpm lint:file <path>` and fix what it reports. Hooks do this for you in Claude Code, Codex, Cursor, Antigravity and OpenCode, and check lint, format, types and dead code when you end your turn.
4. Before you say you're done, run `pnpm check` and make it pass. See [.agents/workflow.md](.agents/workflow.md) for tests and commits.

## Code Structure

Follow the rules in `.agents/skills/untangle-codebase/SKILL.md` for every change, not only full refactors:

- Code that changes together lives together (colocate by feature, not by layer); code that changes for different reasons stays untied.
- No hidden links: no duplicated logic or values, no implicit globals, call orders or conventions callers must just know.
- No needless links: depend on interfaces not internals; stable code never imports more volatile code; keep modules deep.
- No surplus: no pass-through wrappers, speculative config or dead code.
- Avoid special cases (one-value `if`s, caller-specific params, swallowed errors, retries/sleeps, disabled tests); fix the design instead.
- No prose comments: only functional directives, single-line `// WARNING:` footguns, and TSDoc on exported API. Rationale goes in the PR.
- Tests only if they would fail on a real regression. A test of one module sits beside it (or in that folder's `test/`). The root `test/` holds end-to-end tests, whole-app integration tests, the hook tests and shared helpers named `*.test-utils.ts`. The file name picks the runner: `*.unit.test.ts` and `*.int.test.ts` (Node), `*.dom.test.tsx` (jsdom), `*.browser.test.tsx` and `*.touch.browser.test.tsx` (Chromium), `*.e2e.test.ts` (Playwright). No mocks, fixed sleeps, retries or raised timeouts.

`@interfere/landmines` (see `.oxlintrc.json`) enforces these rules. Fix the code to satisfy it, never disable a rule. Vendored and generated paths are listed in its `overrides`.

Run `/untangle-codebase` for a whole-codebase pass.

## Observability & Wide Events (evlog)

- All new server routes, background jobs, async Brain turns and provider integrations must emit or enrich wide events through `@/core/server/evlog`. Never scatter `console.*` or ad hoc `payload.logger.*` calls in server runtime code.
- Zero PII and zero secrets. Log only allowlisted operational enums and numeric fields. Keep development and production redaction enabled in `evlog.config.ts`. Never log diary or chat text, Payload document bodies or titles, URLs, query strings, headers, cookies, tokens or raw exception messages.
- Keep routine high-frequency polls and health checks quiet below HTTP 400. Always emit on HTTP 400 or higher and on errors.
- `structure/no-server-console` in `tools/lint-structure.mjs` enforces the logging rule. Only evlog bootstrap (`src/core/server/evlog.ts` and `src/core/server/start.mjs`), standalone CLIs (`src/modules/*/server/*.cli.ts`) and tests are exempt. Fixtures live in `test/architecture.test.mjs`.

## Archive capabilities

Read [the conversation decision and worked example](docs/trusted-conversations.md) before changing archive access. Derive authority from the authenticated request and live host. Keep evidence operations in the archive domain and credentials at the adapter. Preserve Entry authorship. Verify with `pnpm test:architecture`, synthetic fixtures and `pnpm check`. Never use a personal database or live channel as a fixture.

## Design system

The UI is the CILAS design system: Arc components in `src/components/arc/` on Arc's `foundation.css`, with the frontend token layers `src/shared/ui/theme/skin.css` and `public-theme.css` (the public frame, under `[data-site-frame]`). For any UI work, and on every design note from the user, read and follow `.agents/skills/design-taste/SKILL.md`, and the Arc skill at `.agents/skills/arc/SKILL.md`.

Order of choice for a UI part: the Arc component already in `src/components/arc`, the free Arc registry, a ui-sdk wrapper in `src/components/sdk/` (our own first-party code in the Arc style: tokens, radii, focus ring, motion, reduced motion), a Radix primitive the repo already uses, then your own code. Never use two primitive families for one job. Only `src/components/sdk/` imports `@ui-sdk/*` (lint rule `no-restricted-imports`); app code imports the wrapper. Before you change a wrapper, read `.agents/skills/ui-sdk/SKILL.md`. ui-sdk is a beta with an exact pin: each wrapper has a browser test, and a ui-sdk upgrade is its own PR. `shadcn/no-restyle` and `shadcn/no-arbitrary-values` keep appearance in Arc's props, not in `className`.

## Branches and PRs

Never commit or push directly to `main`. Do all work on a feature branch or worktree and merge it through a pull request after CI passes. `main` is protected by a strict GitHub ruleset with no bypass, and the local `pre-push` hook (`guard-main`) rejects any push to `main`.

## Commit hooks

Never commit or push with `LEFTHOOK=0` (or `--no-verify`) unless the user says so. The hooks lint and format staged files and check the commit subject (`<type>(<scope>): <summary>`); see `docs/commit-checks.md`.
