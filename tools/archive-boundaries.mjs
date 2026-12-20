import { dirname, join, posix } from 'node:path'
import { readFileSync, readdirSync } from 'node:fs'
import ts from 'typescript'

const prefix = 'src/modules/archive/'
const role = (path) =>
  path.startsWith('server/archive-import') || path.startsWith('server/goodreads')
    ? 'import'
    : path.replace(/^collections\//u, '').split('/')[0]
const transports = new Set(['worker', 'import', 'mcp', 'conversation', 'providers'])
const writers = new Set([
  'knowledge/scoring',
  'knowledge/extraction-writes',
  'knowledge/discovery-evidence',
])
const privileged = new Map(
  Object.entries({
    'collections/providers/reconcile': 1,
    'collections/Claims': 1,
    'collections/Connections': 1,
    'collections/Entries': 1,
    'collections/entry-links': 6,
    'collections/knowledge/extraction-writes': 1,
    'collections/knowledge/scoring': 2,
    'collections/mcp/propose-seed-questions': 1,
    'server/archive-import-context': 1,
  }),
)

function allowed(source, target) {
  const from = role(source)
  const to = role(target)
  const path = target.replace(/^collections\//u, '')
  if (from === to) return true
  if (source === 'collections/index')
    return (
      /^(?:worker|providers|conversation)\/endpoints$|^mcp\/(?:tools|prompts)$/u.test(path) ||
      !transports.has(to)
    )
  if (to === 'providers')
    return path === 'providers/voyage'
      ? ['worker', 'mcp'].includes(from)
      : from === 'import' && ['providers/catalog', 'providers/reconcile'].includes(path)
  if (transports.has(to)) return false
  if (from === 'conversation')
    return (
      [
        'access/trust',
        'access/read',
        'owner-request',
        'error',
        'zod',
        'payload',
        'node:crypto',
        'node:http',
        'node:path',
        'varlock/env',
        'knowledge/engine',
      ].includes(path) || to === 'model'
    )
  if (writers.has(path))
    return (
      ['mcp', 'worker', 'knowledge'].includes(from) ||
      ['access/review'].includes(source.replace('collections/', ''))
    )
  if (to === 'db')
    return (
      ['worker', 'providers', 'knowledge', 'access', 'import'].includes(from) ||
      [
        'mcp/commit-entry-extraction',
        'mcp/evidence',
        'mcp/propose-seed-questions',
        'mcp/score-creative-seeds',
        'capture',
        'reading',
        'entry-correspondence',
        'entry-links',
        'episode-target',
      ].includes(source.replace('collections/', ''))
    )
  return true
}

function imports(source, body) {
  return ts.preProcessFile(body, true, true).importedFiles.map(({ fileName }) => {
    const full = fileName.startsWith('.')
      ? posix.join(prefix, dirname(source), fileName)
      : posix.normalize(fileName.replace(/^@\//u, 'src/'))
    return full.startsWith(prefix) ? full.slice(prefix.length).replace(/\.[jt]sx?$/u, '') : full
  })
}

function checkPrivilege(file, body) {
  let count = 0
  const inspect = (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText().replaceAll(/['"]/gu, '') === 'overrideAccess' &&
      node.initializer.kind !== ts.SyntaxKind.FalseKeyword
    )
      count++
    if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === 'db' &&
      !['collections/db', 'server/goodreads.cli'].includes(file)
    )
      count++
    ts.forEachChild(node, inspect)
  }
  inspect(ts.createSourceFile(file + '.ts', body, ts.ScriptTarget.Latest, true))
  return count > (privileged.get(file) ?? 0)
}

export function violations(files) {
  const problems = []
  const graph = new Map()
  for (const [file, body] of files) {
    if (checkPrivilege(file, body)) problems.push(file + ' privileged access')
    const edges = imports(file, body)
    graph.set(file, edges)
    for (const edge of edges) {
      if (
        !allowed(file, edge) ||
        (role(file) === 'conversation' &&
          ['@payloadcms/db-postgres', '@payload-config', '@payloadcms/plugin-mcp'].includes(edge))
      )
        problems.push(file + ' cannot import ' + edge)
    }
  }
  const seen = new Set()
  const active = new Set()
  function visit(file) {
    if (active.has(file)) problems.push('cycle through ' + file)
    if (seen.has(file)) return
    seen.add(file)
    active.add(file)
    for (const next of graph.get(file) ?? []) visit(next)
    active.delete(file)
  }
  for (const key of graph.keys()) visit(key)
  return problems
}

export function archiveFiles() {
  return readdirSync(prefix, { recursive: true })
    .filter((name) => /\.tsx?$/u.test(name) && !name.includes('.test.'))
    .map((name) => [name.replace(/\.tsx?$/u, ''), readFileSync(join(prefix, name), 'utf8')])
}
