import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'

// WARNING: keep every dispatcher text ever shipped in `dispatcherTexts`, or old installs fail as "another hook".
const hooks = ['pre-commit', 'commit-msg', 'pre-push']
const dispatcherV1 = (name) => `#!/bin/sh
# Per-worktree Lefthook dispatcher v1
[ "\$LEFTHOOK" = "0" ] && exit 0
# Older branches/checkouts can lack this feature.
[ -f lefthook.yml ] && [ -f scripts/install-commit-hooks.mjs ] || exit 0
if [ ! -f node_modules/lefthook/bin/index.js ]; then
  echo 'Commit checks: run pnpm install (or LEFTHOOK=0 to skip once).' >&2
  exit 1
fi
exec node node_modules/lefthook/bin/index.js run ${name} "\$@"
`
const dispatcher = (name) => `#!/bin/sh
# Shared Lefthook dispatcher v2
[ "\$LEFTHOOK" = "0" ] && exit 0
# Older branches/checkouts can lack this feature.
[ -f lefthook.yml ] && [ -f scripts/install-commit-hooks.mjs ] || exit 0
root=.
if [ ! -f node_modules/lefthook/bin/index.js ]; then
  common=\$(cd "\$(git rev-parse --git-common-dir)" 2>/dev/null && pwd)
  root=\$(dirname "\$common")
  if [ ! -f "\$root/node_modules/lefthook/bin/index.js" ]; then
    echo 'Commit checks: run pnpm install (or LEFTHOOK=0 to skip once).' >&2
    exit 1
  fi
  PATH="\$root/node_modules/.bin:\$PATH"
  # Oxlint JS plugins and tsgo resolve packages from this worktree, which has none.
  LEFTHOOK_EXCLUDE="lint,typecheck\${LEFTHOOK_EXCLUDE:+,\$LEFTHOOK_EXCLUDE}"
  export PATH LEFTHOOK_EXCLUDE
  echo 'Commit checks: no node_modules here; formatting only (lint and typecheck need pnpm install).' >&2
fi
exec node "\$root/node_modules/lefthook/bin/index.js" run ${name} "\$@"
`
const dispatcherTexts = (name) => [dispatcherV1(name), dispatcher(name)]

function git(...args) {
  const result = spawnSync('git', args, { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(result.stderr || `git ${args.join(' ')} failed`)
  return result.stdout.trim()
}

function optionalConfig(...args) {
  const result = spawnSync('git', ['config', ...args], { encoding: 'utf8' })
  if (result.status === 1) return null
  if (result.status !== 0) throw new Error(result.stderr)
  return result.stdout.trim()
}

function shouldInstall() {
  return (
    !process.env.CI &&
    process.env.LEFTHOOK !== '0' &&
    existsSync('.git') &&
    existsSync('lefthook.yml')
  )
}

function canTakeOver(currentPath, currentDir, hooksDir) {
  if (currentDir === hooksDir || basename(currentDir) === 'commit-hooks') return true
  if (currentPath === '.husky') return !existsSync(currentDir)
  if (currentPath !== null) return false
  return (
    !existsSync(currentDir) || readdirSync(currentDir).every((name) => name.endsWith('.sample'))
  )
}

function assertOnlyOurHooks(hookPaths) {
  for (const { name, path } of hookPaths) {
    if (existsSync(path) && !dispatcherTexts(name).includes(readFileSync(path, 'utf8'))) {
      throw new Error(`Refusing to replace another hook: ${path}`)
    }
  }
}

// WARNING: extensions.worktreeConfig changes where core.bare and core.worktree are read.
function enableWorktreeConfig() {
  if (optionalConfig('--local', '--get', 'extensions.worktreeConfig') === 'true') return
  const customLayout =
    optionalConfig('--local', '--get', 'core.worktree') ||
    optionalConfig('--local', '--get', 'core.bare') === 'true'
  if (customLayout) {
    throw new Error('Custom core.worktree/bare setup: chain Lefthook from your existing hooks.')
  }
  git('config', '--local', 'extensions.worktreeConfig', 'true')
}

function writeHooks(hooksDir, hookPaths) {
  mkdirSync(hooksDir, { recursive: true })
  for (const { path, text } of hookPaths) writeFileSync(path, text, { mode: 0o755 })
  git('config', '--worktree', 'core.hooksPath', hooksDir)
  if (optionalConfig('--local', '--get', 'core.hooksPath') === null) {
    git('config', '--local', 'core.hooksPath', hooksDir)
  }
}

function install() {
  if (!shouldInstall()) return

  const defaultPath = resolve(git('rev-parse', '--git-common-dir'))
  const hooksDir = resolve(defaultPath, 'commit-hooks')
  const hookPaths = hooks.map((name) => ({
    name,
    path: resolve(hooksDir, name),
    text: dispatcher(name),
  }))
  const currentPath = optionalConfig('--get', 'core.hooksPath')
  const currentDir = currentPath !== null ? resolve(currentPath) : resolve(defaultPath, 'hooks')

  if (!canTakeOver(currentPath, currentDir, hooksDir)) {
    console.warn(
      `Preserving custom hooks at ${currentDir}. Chain "pnpm exec lefthook run pre-commit" from your hook; see docs/commit-checks.md.`,
    )
    return
  }

  assertOnlyOurHooks(hookPaths)
  enableWorktreeConfig()
  writeHooks(hooksDir, hookPaths)
  console.log(`Commit hooks installed for this checkout: ${hooksDir}`)
}

install()
