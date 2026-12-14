import { spawnSync } from 'node:child_process'

import { bin, hookArgs, lintableFiles, missingDependencies, project } from './hook-io.mjs'

const pathKeys = new Set([
  'file_path',
  'filePath',
  'path',
  'Path',
  'TargetFile',
  'target_file',
  'file',
])
const patchHeader = /^\*\*\* (?:Add File|Update File|Move to): (.+)$/gm
const readOnlyTool = /read|view|grep|glob|search|list|fetch/i

function collect(value, found) {
  if (typeof value === 'string') {
    for (const match of value.matchAll(patchHeader)) found.add(match[1].trim())
  } else if (Array.isArray(value)) {
    for (const item of value) collect(item, found)
  } else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (pathKeys.has(key) && typeof item === 'string') found.add(item)
      else collect(item, found)
    }
  }
  return found
}

const toolInput = (input) =>
  input.tool_input ?? input.toolCall?.args ?? input.args ?? input.input ?? {}
const toolName = (input) => String(input.tool_name ?? input.toolCall?.name ?? input.tool ?? '')

function lintReport(files) {
  if (files.length === 0) return ''
  if (missingDependencies) return missingDependencies
  const result = spawnSync(
    bin('oxlint'),
    ['--quiet', '--no-error-on-unmatched-pattern', '--', ...files],
    {
      cwd: project,
      encoding: 'utf8',
    },
  )
  if (result.status === 0) return ''
  return `Lint errors in the files you just edited. Fix them before you continue (rerun with \`pnpm lint:file <path>\`):\n\n${result.stdout}${result.stderr}`.trim()
}

const { agent, input } = hookArgs('lint-edited.mjs')
const base = typeof input.cwd === 'string' && input.cwd ? input.cwd : project
const edited = readOnlyTool.test(toolName(input)) ? [] : [...collect(toolInput(input), new Set())]
const report = lintReport(lintableFiles(edited, base))

if (agent === 'claude' || agent === 'codex') {
  if (report) {
    process.stderr.write(`${report}\n`)
    process.exit(2)
  }
} else if (agent === 'cursor') {
  process.stdout.write(JSON.stringify(report ? { additional_context: report } : {}))
} else if (agent === 'antigravity') {
  const result = typeof input.result === 'string' ? input.result : ''
  process.stdout.write(JSON.stringify(report ? { overwriteResult: `${result}\n\n${report}` } : {}))
} else {
  process.stdout.write(report)
}
