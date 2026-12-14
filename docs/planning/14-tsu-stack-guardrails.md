# tsu-stack guardrails: what to port

Source: `/Users/salah/Developer/tsu-stack` (github `tsu-moe/tsu-stack`). Goal: agents follow one structure, and a mistake fails a check before it reaches `main`.

## What tsu-stack does

| Guardrail                                                                       | How tsu-stack does it                                                                                                           | Port?                                                                                                                                                 |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Feature-sliced layers `routes → pages → widgets → features → entities → shared` | `eslint-plugin-fsd-lint`                                                                                                        | Yes, with `eslint-plugin-boundaries` instead (see below)                                                                                              |
| Shared code lives with its closest owner                                        | custom `closer-web-owner` rule (`tools/eslint-enforce-module-boundaries`)                                                       | Yes, rewritten as an `@oxlint/plugins` rule. It hardcodes `routes`, so it needs `src/app`.                                                            |
| Folder name sets the file suffix (`utils/` → `.util.ts`)                        | custom `tools/eslint-enforce-folder-suffixes`                                                                                   | Partly. Drop the `__tests__` and `__e2e__` entries, which landmines rejects. Scope `hooks/` to `src/**/ui` so Payload collection hooks don't collide. |
| Monorepo package public API                                                     | custom `package-public-api`                                                                                                     | No: single package                                                                                                                                    |
| React correctness                                                               | `oxlint-plugin-react-doctor`, `eslint-plugin-react-hooks` (React Compiler rules), `@tanstack/eslint-plugin-router` and `-query` | Yes, at `error` on our code. tsu-stack sets most react-doctor rules to `warn`, which blocks nothing.                                                  |
| Type-aware TS rules                                                             | `typeAware` + `typeCheck` through Vite+                                                                                         | Yes, with `oxlint-tsgolint`                                                                                                                           |
| Dead code, duplicates, unresolved imports                                       | fallow                                                                                                                          | Yes, with `src/components/arc` and `sdk` ignored                                                                                                      |
| Conventional commits                                                            | commitlint `commit-msg` hook                                                                                                    | Yes, as a small `scripts/check-commit-message.mjs` run by lefthook's `commit-msg` and CI                                                              |
| Typed, validated env                                                            | varlock `.env.schema`, generated `env.d.ts`, checked in CI                                                                      | Yes                                                                                                                                                   |
| Dependency updates                                                              | renovate: pinned, 3-day minimum age, action digests pinned, majors never automerged                                             | Yes                                                                                                                                                   |
| Topic guides                                                                    | `.agents/*.md` (organization, data-flow, testing, comments, ...)                                                                | Yes, trimmed to this stack                                                                                                                            |
| Skills                                                                          | `new-feature`, `align-agents`, `grilling`, `unslop`, `technical-writing`                                                        | `new-feature` and `align-agents`                                                                                                                      |
| Comment policy                                                                  | `.agents/comments.md`, looser than ours                                                                                         | No: keep the landmines `no-comments` rule                                                                                                             |

## Verified on plain oxlint 1.97 (probes)

- `options.typeAware` with `oxlint-tsgolint`: `switch-exhaustiveness-check` and `prefer-nullish-coalescing` fire. On the current `src`, the defaults raise 8 warnings and no errors.
- A custom rule written with `definePlugin` / `defineRule` from `@oxlint/plugins` loads as a jsPlugin. tsu-stack's tools import the same API through `vite-plus/lint/plugins`, so porting them means changing one import.
- `eslint-plugin-boundaries` with `eslint-import-resolver-typescript`:
  - `boundaries/no-unknown-files` fails a file outside every declared layer.
  - `boundaries/dependencies` fails `features → pages`.
- `eslint-plugin-fsd-lint`, react-doctor and the react-hooks and TanStack plugins fire on violations. fsd-lint ignores files outside its six folder names, so it cannot fence `src/components` or `src/lib`.

- A Payload collection at `src/modules/<name>/collections/`, exported from the module's `index.ts` and spread into `payload.config.ts`, works. Its custom admin component (`/modules/<name>/ui/...#Export`) lands in the generated import map, and its type lands in `payload-types.ts`. Payload's own skill shows the single-app `src/collections` layout; nothing in it requires that path.

## Open-source choice

| Job         | Candidates (stars, license, last push)                                                                                                                                                                                                                    | Pick                                                                                                                                                                                                                                 |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Layer rules | `eslint-plugin-boundaries` (1.0k, MIT, 16 contributors, v7.4); `oxlint-plugin-boundaries` (3 stars, 1 contributor, alpha 0.2, oxlint-native, no resolver); `steiger`, official FSD (471, MIT, separate CLI); `eslint-plugin-fsd-lint` (66, MIT, Apr 2026) | `eslint-plugin-boundaries`. The oxlint-native plugin is faster but cannot keep one module out of another's internals (it has no captures) and cannot fail stray files. On 222 files, boundaries adds about 0.8 s to a full lint run. |
| Dead code   | knip (12.8k, ISC); fallow (5.5k, MIT)                                                                                                                                                                                                                     | fallow: tsu-stack's choice, and it also finds duplicates. knip if fallow misreads the Payload import map.                                                                                                                            |
| Env         | varlock (5.5k, MIT); `@t3-oss/env-core` (4.0k, MIT, last push Apr 2026)                                                                                                                                                                                   | varlock: more active, the schema also documents each var, and it redacts secrets in logs                                                                                                                                             |
| React lint  | react-doctor (15k, modified MIT)                                                                                                                                                                                                                          | Adopt. The license only forbids using its code to train AI and reselling it as a service; linting is fine.                                                                                                                           |
| Commits     | commitlint (18.9k, MIT)                                                                                                                                                                                                                                   | Not adopted: one regex and a length check in `scripts/check-commit-message.mjs` cover the rule without a config and four packages.                                                                                                   |

## How agents get alerted

1. Edit time: after each edit, `scripts/agent-hooks/lint-edited.mjs` lints the files named in the tool input and puts the errors in the tool result. Committed hook files call it:
   - Claude Code: `.claude/settings.json`
   - Codex: `.codex/hooks.json`
   - Cursor: `.cursor/hooks.json`
   - Antigravity: `.agents/hooks.json`
   - OpenCode: `.opencode/plugins/lint-edited.js`
2. End of turn: `scripts/agent-hooks/check-turn.mjs` runs lint, format, types and fallow on the changed files and sends the agent back once if they fail (Claude Code, Codex, Cursor, Antigravity). This catches files written through the shell, which edit hooks never see.
3. `pnpm agents:setup` installs dependencies and commit hooks; `pnpm agents:doctor` checks them, the agent hook files and the skill links without changing anything.
4. Commit time: lefthook (pre-commit, commit-msg, pre-push).
5. One command: `pnpm check`, named in `AGENTS.md`.
6. Build time: TanStack Start import protection fails the build when browser code reaches server-only files.
7. CI on GitHub, with a `main` ruleset that requires the checks.

Every rule on our own code is `error`. A `warn` blocks nothing.
