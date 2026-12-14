import { spawnSync } from 'node:child_process'

import { bin, failure, hookArgs, lintableFiles, missingDependencies, project } from './hook-io.mjs'

const { agent, input } = hookArgs('check-turn.mjs')
const continued =
  input.stop_hook_active === true ||
  input.continuationActive === true ||
  (input.loop_count ?? 0) > 0

function changedFiles() {
  const status = spawnSync('git', ['status', '--porcelain', '--untracked-files=all', '-z'], {
    cwd: project,
    encoding: 'utf8',
  })
  const paths = status.stdout
    .split('\0')
    .filter((entry) => entry.length > 3 && entry[0] !== 'D' && entry[1] !== 'D')
    .map((entry) => entry.slice(3))
  return lintableFiles(paths)
}

function turnReport() {
  const files = changedFiles()
  if (files.length === 0) return ''
  if (missingDependencies) return missingDependencies
  const problems = [
    failure('Lint (pnpm lint:file <path>)', bin('oxlint'), [
      '--quiet',
      '--no-error-on-unmatched-pattern',
      '--',
      ...files,
    ]),
    failure('Format (pnpm format <path>)', bin('oxfmt'), [
      '--check',
      '--no-error-on-unmatched-pattern',
      '--',
      ...files,
    ]),
    failure('Types (pnpm typecheck)', bin('tsgo'), ['--noEmit']),
    failure('Dead code and duplicates (pnpm check:deadcode)', bin('fallow'), ['dead-code']),
  ].filter(Boolean)
  if (problems.length === 0) return ''
  return `Your changes do not pass the project checks yet. Fix these before you finish, then run \`pnpm check\`:\n\n${problems.join('\n\n')}`
}

const report = continued ? '' : turnReport()

if (!report) {
  if (agent === 'cursor' || agent === 'antigravity') process.stdout.write('{}')
} else if (agent === 'claude' || agent === 'codex') {
  process.stdout.write(JSON.stringify({ decision: 'block', reason: report }))
} else if (agent === 'cursor') {
  process.stdout.write(JSON.stringify({ followup_message: report }))
} else if (agent === 'antigravity') {
  process.stdout.write(JSON.stringify({ decision: 'continue', reason: report }))
} else {
  process.stdout.write(report)
}
