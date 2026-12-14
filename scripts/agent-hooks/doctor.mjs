import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const project = fileURLToPath(new URL('../..', import.meta.url))
const fix = process.argv.includes('--fix')
const editAndTurnChecks = ['lint-edited.mjs', 'check-turn.mjs']
const agentHooks = {
  'Claude Code': ['.claude/settings.json', 'claude', editAndTurnChecks],
  Codex: ['.codex/hooks.json', 'codex', editAndTurnChecks],
  Cursor: ['.cursor/hooks.json', 'cursor', editAndTurnChecks],
  Antigravity: ['.agents/hooks.json', 'antigravity', editAndTurnChecks],
  OpenCode: ['.opencode/plugins/lint-edited.js', 'opencode', ['lint-edited.mjs']],
}
const commitHooks = ['pre-commit', 'commit-msg', 'pre-push']
const problems = []

function run(command, args) {
  return spawnSync(command, args, {
    cwd: project,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  })
}

const dependenciesInstalled = () => existsSync(resolve(project, 'node_modules/.bin/oxlint'))

function commitHooksInstalled() {
  const hooksPath = run('git', ['config', '--get', 'core.hooksPath']).stdout.trim()
  return (
    hooksPath !== '' && commitHooks.every((name) => existsSync(resolve(project, hooksPath, name)))
  )
}

function ensure(label, ok, setup) {
  if (ok()) return
  if (fix) {
    console.log(`Setting up ${label}...`)
    setup()
    if (ok()) return
  }
  problems.push(`${label} missing. Run \`pnpm agents:setup\` and read its output.`)
}

ensure('dependencies', dependenciesInstalled, () => run('pnpm', ['install', '--frozen-lockfile']))
if (!process.env.CI) {
  ensure('commit hooks', commitHooksInstalled, () =>
    run('node', ['scripts/install-commit-hooks.mjs']),
  )
}

for (const [agent, [file, name, scripts]] of Object.entries(agentHooks)) {
  const path = resolve(project, file)
  const text = existsSync(path) ? readFileSync(path, 'utf8') : ''
  for (const script of scripts) {
    if (!text.includes(`scripts/agent-hooks/${script}`) || !text.includes(name)) {
      problems.push(
        `${agent}: ${file} no longer runs scripts/agent-hooks/${script}; restore it with \`git checkout -- ${file}\`.`,
      )
    }
  }
}

const skills = resolve(project, '.agents/skills')
for (const skill of readdirSync(skills)) {
  const link = resolve(project, '.claude/skills', skill)
  if (!existsSync(link) || realpathSync(link) !== realpathSync(resolve(skills, skill))) {
    problems.push(
      `Claude Code cannot see the ${skill} skill. Run \`ln -sfn ../../.agents/skills/${skill} .claude/skills/${skill}\`.`,
    )
  }
}

if (problems.length > 0) {
  console.error(`Agent setup is incomplete:\n- ${problems.join('\n- ')}`)
  process.exit(1)
}
console.log(
  'Agent setup OK: dependencies, commit hooks, skills, and the edit and end-of-turn checks for every agent.',
)
