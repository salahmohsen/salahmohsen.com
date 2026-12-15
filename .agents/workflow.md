# Workflow

## Before you start

Work in your own checkout or worktree; two agents never edit the same one. Run `pnpm agents:setup` once in it, before your first edit. It installs dependencies and commit hooks when they are missing, then checks the agent hooks and skill links. `pnpm agents:doctor` runs the same checks without changing anything. If either reports a problem, fix that first.

## While you edit

Edit files with your agent's edit tools, not shell redirects or heredocs: the edit hooks see only tool edits.

After each file you change, run `pnpm lint:file <path> [<path>...]` and fix every error before you move on. Claude Code, Codex, Cursor, Antigravity and OpenCode run it for you after each edit through the committed hooks (`.claude/settings.json`, `.codex/hooks.json`, `.cursor/hooks.json`, `.agents/hooks.json`, `.opencode/plugins/lint-edited.js`); their errors appear in the tool result. Any other agent runs it by hand.

When you end your turn, Claude Code, Codex, Cursor and Antigravity also run lint, format, types and fallow on every changed file. If they fail, the agent is sent back once with the report.

Codex loads project hooks only after a one-time setup per machine: run `codex exec --trust` in the repo, then approve the hooks in Codex's `/hooks` view. Until then, run `pnpm lint:file` by hand.

Lint errors explain the fix. A `structure(file-location)` or `boundaries(dependencies)` error means the file or import breaks [architecture.md](architecture.md): move the code, don't work around the rule. An `[import-protection]` build error means browser code reaches a server-only file: go through a `*.functions.ts` server function instead.

## Before you say you're done

Run `pnpm check` and make it pass. It runs the doctor, typecheck, lint, dead-code and duplication checks (fallow), React Doctor, formatting, and the architecture and agent-hook tests. Then run the tests that cover your change (`pnpm test:unit`, `pnpm test:int`, or `pnpm test:e2e`). `pnpm report:health` lists complexity hotspots when you refactor.

On a branch, `pnpm exec fallow audit --base main` shows what the branch adds: dead code, duplication, complexity, added suppressions and weakened tests. CI posts the same report on the pull request and fails on what the pull request introduces. The `fallow` skill (`.agents/skills/fallow/SKILL.md`) explains every fallow command.

`pnpm check:react` runs React Doctor on first-party React code (vendored Arc and generated Payload files are skipped in `doctor.config.json`) and fails on any warning. The `react-doctor` skill (`.agents/skills/react-doctor/SKILL.md`) lists the pinned commands; never run `npx react-doctor@latest`.

Never disable a lint rule, add `fallow-ignore`, or skip a hook to get green. Fix the code. If a rule is wrong, stop and tell the user.

## Dependencies

pnpm installs only versions published at least 3 days ago (`minimumReleaseAge` in `pnpm-workspace.yaml`). Renovate opens the upgrade PRs; a ui-sdk upgrade is always its own PR.

## Commits

Commit only when the user asks. The subject is `<type>(<scope>): <summary>` in at most 72 characters, with type one of feat, fix, refactor, perf, test, docs, build, ci, chore, style or revert, e.g. `feat(notes): add the notes module`. The `commit-msg` hook rejects anything else. Never pass `--no-verify` or `LEFTHOOK=0` unless the user says so.

Never commit or push directly to `main`. Work on a feature branch or worktree and merge through a pull request after CI passes. `main` is protected by a strict GitHub ruleset with no bypass, and the local `pre-push` hook rejects any push to `main` (`guard-main`).
