import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const project = fileURLToPath(new URL('..', import.meta.url))
const fixture = realpathSync(mkdtempSync(join(tmpdir(), 'agent-hooks-')))
for (const file of [
  '.oxlintrc.json',
  'tsconfig.json',
  'oxfmt.config.ts',
  'tools',
  'scripts/agent-hooks',
]) {
  cpSync(join(project, file), join(fixture, file), { recursive: true })
}
symlinkSync(join(project, 'node_modules'), join(fixture, 'node_modules'))
writeFileSync(join(fixture, 'package.json'), '{"type":"module","private":true}\n')
writeFileSync(join(fixture, '.gitignore'), 'node_modules\n')
const git = (...args) => spawnSync('git', args, { cwd: fixture, encoding: 'utf8' })
git('init', '-q', '-b', 'main')
git('add', '.')
git(
  '-c',
  'user.name=t',
  '-c',
  'user.email=t@t',
  '-c',
  'core.hooksPath=/dev/null',
  'commit',
  '-qm',
  'base',
)
after(() => rmSync(fixture, { recursive: true, force: true }))

const bad = 'src/shared/lib/bad.ts'
const clean = 'src/shared/lib/clean.ts'
for (const [path, source] of [
  [bad, 'export const broken = ;\n'],
  [clean, "export const value = 'value'\n"],
]) {
  mkdirSync(dirname(join(fixture, path)), { recursive: true })
  writeFileSync(join(fixture, path), source)
}

function hook(script, agent, input) {
  const result = spawnSync(
    process.execPath,
    [join(fixture, 'scripts/agent-hooks', script), agent],
    {
      cwd: fixture,
      input: JSON.stringify(input),
      encoding: 'utf8',
    },
  )
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

const editInputs = (path) => ({
  claude: { tool_input: { file_path: join(fixture, path) } },
  codex: { tool_input: { command: `*** Begin Patch\n*** Update File: ${path}\n*** End Patch` } },
  cursor: { tool_input: { file_path: path } },
  antigravity: { toolCall: { args: { Path: join(fixture, path) } }, result: 'edited' },
  opencode: { args: { filePath: join(fixture, path) } },
})

test('every agent hears about lint errors in the file it just edited', () => {
  for (const [agent, input] of Object.entries(editInputs(bad))) {
    const { status, stdout, stderr } = hook('lint-edited.mjs', agent, input)
    const report = {
      claude: () => status === 2 && stderr,
      codex: () => status === 2 && stderr,
      cursor: () => JSON.parse(stdout).additional_context,
      antigravity: () => JSON.parse(stdout).overwriteResult,
      opencode: () => stdout,
    }[agent]()
    assert.match(String(report), /Lint errors[\s\S]*bad\.ts/, agent)
  }
  assert.match(
    hook('lint-edited.mjs', 'antigravity', editInputs(bad).antigravity).stdout,
    /^\{"overwriteResult":"edited\\n/,
  )
})

test('a clean edit, or a path that only appears in tool output, stays silent', () => {
  for (const [agent, input] of Object.entries(editInputs(clean))) {
    const { status, stdout, stderr } = hook('lint-edited.mjs', agent, input)
    assert.equal(status, 0, `${agent}: ${stderr}`)
    assert.ok(stdout === '' || stdout === '{}', `${agent}: ${stdout}`)
  }
  const outputOnly = {
    tool_input: { command: 'ls' },
    tool_response: { file_path: join(fixture, bad) },
  }
  assert.equal(hook('lint-edited.mjs', 'claude', outputOnly).status, 0)
  const readOnly = { tool_name: 'Read', tool_input: { file_path: join(fixture, bad) } }
  assert.equal(hook('lint-edited.mjs', 'claude', readOnly).status, 0)
  assert.equal(
    hook('lint-edited.mjs', 'opencode', { tool: 'read', args: { filePath: bad } }).stdout,
    '',
  )
})

test('the end-of-turn check blocks once on a dirty tree, then lets the agent stop', () => {
  const block = JSON.parse(hook('check-turn.mjs', 'claude', {}).stdout)
  assert.equal(block.decision, 'block')
  assert.match(block.reason, /Lint[\s\S]*bad\.ts/)
  assert.equal(JSON.parse(hook('check-turn.mjs', 'antigravity', {}).stdout).decision, 'continue')
  assert.match(JSON.parse(hook('check-turn.mjs', 'cursor', {}).stdout).followup_message, /bad\.ts/)
  assert.equal(hook('check-turn.mjs', 'codex', { stop_hook_active: true }).stdout, '')
  assert.equal(hook('check-turn.mjs', 'antigravity', { continuationActive: true }).stdout, '{}')
  assert.equal(hook('check-turn.mjs', 'cursor', { loop_count: 1 }).stdout, '{}')
  assert.equal(
    hook('check-turn.mjs', 'antigravity', { terminationReason: 'USER_CANCELED' }).stdout,
    '{}',
  )
})

test('the end-of-turn check is silent when nothing changed', () => {
  rmSync(join(fixture, 'src'), { recursive: true, force: true })
  assert.equal(hook('check-turn.mjs', 'claude', {}).stdout, '')
})

test('the end-of-turn lint and format checks pass when only lint-ignored files changed', () => {
  mkdirSync(join(fixture, 'prototypes'), { recursive: true })
  writeFileSync(join(fixture, 'prototypes/page.js'), 'export const draft = 1\n')
  assert.doesNotMatch(hook('check-turn.mjs', 'claude', {}).stdout, /Lint|Format/)
})
