# Commit checks

Run `pnpm install --frozen-lockfile` after cloning or opening a linked T3 worktree.
The root `prepare` script installs this checkout's hook. If install scripts were
disabled, run `pnpm hooks:install` afterward. Lefthook is pinned to 2.2.2; its own
dependency postinstall is disabled in pnpm so it cannot install shared hooks before
our installer runs. Use pnpm for dependency installation.

The pre-commit hook checks staged JS/TS with Oxlint (`.oxlintrc.json`) and
ordinary automatic fixes, then formats those files with Oxfmt (`oxfmt.config.ts`).
The landmines and shadcn rules run as Oxlint JS plugins. Staged CSS, SCSS, Less,
JSON/JSONC, YAML, Markdown/MDX and HTML receive formatting. The two file groups run
sequentially. Warnings remain warnings; unfixable lint and parsing errors block the
commit.

Lefthook stages fixes only for the selected files. It hides unstaged hunks in
partially staged files while checks run, then restores them. Formatting applies to
the selected staged version of the whole file, not only the selected lines. If
restoring unstaged edits would conflict with the fixes, the commit fails and the
original staging and working edits are restored. Review the diff and resolve the
overlap before retrying. No pre-commit hook runs full tests, type checks, builds or services.

`oxfmt.config.ts` `ignorePatterns` exclude the agent skills, `tsconfig.json` and archived
planning documents. `.oxlintrc.json` `ignorePatterns` exclude generated Payload types,
the route tree, the import map and build output. This setup does not
format the existing repository or require its warning baseline to be cleaned up.

## Commit message check

The `commit-msg` hook runs `scripts/check-commit-message.mjs`. The subject must be
`<type>(<scope>): <summary>` in at most 72 characters, with type one of feat, fix,
refactor, perf, test, docs, build, ci, chore, style or revert. It has no dependencies,
so it also runs in worktrees without `node_modules`. CI checks every commit of a pull
request the same way.

## Pre-push check

`git push` runs a second Lefthook hook, `pre-push`, in about 5 seconds. Its `guard-main`
command (`scripts/check-push-target.mjs`) rejects any update or deletion of `refs/heads/main`
on an `https:`, `ssh:` or `git@` remote, and tells you to push a feature branch and open a
pull request. Local-path remotes are not checked. It has no `files` filter, so it also stops
an empty commit. Git runs the hook after it contacts the remote, so the rejection comes before
anything is sent, not before the connection.

The other commands take every file this branch changes against `origin/main` (the same view
CI uses) and run `oxlint` and `oxfmt --check` on them. If the change includes TypeScript or
JSON they also run `tsgo --noEmit` for the whole project. They never fix files, so a pushed
commit is exactly what you committed. They catch the errors that otherwise cost a CI round
trip. Skip the hook once with `LEFTHOOK=0 git push`. The installer writes the `pre-push`
dispatcher next to `pre-commit`, with the same safeguards.

## Git worktrees and existing hooks

The dispatcher lives once in the shared Git directory, `<git-common-dir>/commit-hooks/`,
so every worktree runs the same copy. The installer sets `core.hooksPath` to it in
this checkout's `config.worktree` (it enables `extensions.worktreeConfig`). When the
shared config has no `core.hooksPath`, it also sets it there. A worktree made later
(`git worktree add`, the T3 app) then gets the hook with no install step. A custom
shared value is never changed. Git 2.20 or newer is required.

Run `pnpm agents:setup` in every worktree (AGENTS.md asks agents to), so it has its own
`node_modules` and gets every check. A worktree that skipped it uses the main
checkout's install: the dispatcher finds it from `git rev-parse --git-common-dir`
and puts its `node_modules/.bin` on `PATH`. Staged files are still formatted. Lint and
typecheck are skipped there (`LEFTHOOK_EXCLUDE=lint,typecheck`, with a note), because
Oxlint JS plugins and `tsgo` resolve packages from the worktree. CI still runs them.
If no install exists anywhere, the commit fails and asks for `pnpm install`.

To upgrade an existing install, run `pnpm hooks:install` once in the main checkout. It
rewrites the old v1 dispatcher in place; all worktrees pick it up.

The existing shared `core.hooksPath=.husky` is retained. A missing `.husky` is
bypassed only for the checkout being installed; sibling checkouts keep their
existing configuration. No shared hooks are written or removed. The dispatcher
skips older branches that lack `lefthook.yml` or the installer. A configured branch
with no install anywhere instead asks you to install and blocks the commit.

Custom configured hook directories, existing default hooks (including hooks other
than pre-commit), and modified dispatchers are preserved. The installer warns and
leaves custom hooks alone. To integrate manually, call
`pnpm exec lefthook run pre-commit` from your existing pre-commit hook and propagate
its exit status. Special `core.worktree`/bare configurations require manual setup
instead of an implicit shared-config migration.

To remove the override, run `git config --worktree --unset core.hooksPath`; this
restores the inherited setting, which may still be the stale `.husky` path. Keep
the shared worktree-config extension enabled because other worktrees may use it.
If you relocate the Git metadata, remove that checkout's old override and rerun
`pnpm hooks:install` to refresh the absolute path.

## Opt-out and CI

Do not skip checks with `LEFTHOOK=0` unless the user says so. To skip once, use `LEFTHOOK=0 git commit ...`, or `git commit --no-verify` to
skip Git's pre-commit hook. `LEFTHOOK=0 pnpm install` skips hook installation. CI
skips installation automatically. A source/Docker context without `.git` also
skips it, without requiring a Git executable. Docker copies the prepare script
before dependency installation for this reason. No production environment is
needed for installation or these checks.

CI runs `pnpm test:commit-hooks` against disposable Git repositories and linked
worktrees, using the actual pinned tools and hooks. It also runs
`pnpm check:commit-quality <base-sha>` against changed committed files without
fixing them. Existing full lint, type, unit and production checks remain separate.
Commitlint is optional and is not installed.
