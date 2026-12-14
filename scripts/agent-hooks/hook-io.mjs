import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const project = fileURLToPath(new URL('../..', import.meta.url))
const agents = ['claude', 'codex', 'cursor', 'antigravity', 'opencode']
const lintable = /\.(?:[cm]?[jt]s|[jt]sx)$/

export function hookArgs(script) {
  const agent = process.argv[2]
  if (!agents.includes(agent))
    throw new Error(`Usage: ${script} <${agents.join('|')}> < hook-input.json`)
  const text = readFileSync(0, 'utf8')
  try {
    return { agent, input: JSON.parse(text || '{}') }
  } catch {
    throw new Error(`${script}: hook input is not JSON: ${text.slice(0, 200)}`)
  }
}

/** Repo-relative paths of existing lintable files, outside node_modules. */
export function lintableFiles(paths, base = project) {
  return paths
    .map((path) => (isAbsolute(path) ? path : resolve(base, path)))
    .filter((path) => lintable.test(path) && existsSync(path) && statSync(path).isFile())
    .map((path) => relative(project, path))
    .filter((path) => path && !path.startsWith('..') && !path.split(sep).includes('node_modules'))
}

export function bin(name) {
  return resolve(project, 'node_modules/.bin', name)
}

export const missingDependencies = existsSync(bin('oxlint'))
  ? ''
  : 'Checks could not run: this checkout has no node_modules. Run `pnpm agents:setup` before editing further.'

/** Runs a project tool and returns its output when it fails. */
export function failure(label, command, args) {
  const result = spawnSync(command, args, { cwd: project, encoding: 'utf8' })
  if (result.status === 0) return ''
  return `${label}:\n${`${result.stdout}${result.stderr}`.trim()}`
}
