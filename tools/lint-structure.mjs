import { relative, sep } from 'node:path'

import { definePlugin, defineRule } from '@oxlint/plugins'

const segments = '(collections|server|ui|model)'
const homes = [
  { pattern: /^src\/app\//, home: 'src/app/' },
  {
    pattern: new RegExp(`^src/modules/[a-z][a-z0-9-]*/(index\\.ts|${segments}/.+)$`),
    home: 'src/modules/<name>/',
  },
  { pattern: new RegExp(`^src/core/${segments}/.+$`), home: 'src/core/<segment>/' },
  { pattern: /^src\/shared\/(lib|config|ui)\/.+$/, home: 'src/shared/<segment>/' },
  { pattern: /^src\/components\/(arc|sdk)\//, home: 'src/components/arc/' },
  { pattern: /^src\/lib\/(digits|phone|unread-count|utils)\.ts$/, home: 'src/lib/' },
  { pattern: /^src\/(payload\.config|payload-types|router|routeTree\.gen)\.tsx?$/, home: 'src/' },
  { pattern: /^src\/migrations\/.+$/, home: 'src/migrations/' },
]

const fileLocation = defineRule({
  meta: {
    type: 'problem',
    docs: {
      description: 'Every source file lives in one of the homes listed in .agents/architecture.md.',
    },
  },
  create(context) {
    return {
      Program(node) {
        const path = relative(context.cwd, context.filename).split(sep).join('/')
        if (!path.startsWith('src/') || homes.some(({ pattern }) => pattern.test(path))) return
        context.report({
          node,
          message: `${path} is outside every allowed home. Put feature code in src/modules/<name>/{index.ts,collections,server,ui,model}/, app-wide code in src/core/<collections|server|ui|model>/, domain-free helpers in src/shared/<lib|config|ui>/, and routes in src/app/. See .agents/architecture.md.`,
        })
      },
    }
  },
})

const serverRuntime = [
  /^src\/(?:core|modules\/[^/]+)\/(?:server|collections)\//u,
  /^src\/app\/.+\.ts$/u,
  /^src\/payload\.config\.ts$/u,
]
const bootstrap = new Set(['src/core/server/evlog.ts', 'src/core/server/start.mjs'])
const wrappers = new Set([
  'TSNonNullExpression',
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSTypeAssertion',
  'ChainExpression',
  'ParenthesizedExpression',
])

function unwrap(node) {
  let current = node
  while (wrappers.has(current.type)) current = current.expression
  return current
}

function memberName(expression) {
  const node = unwrap(expression)
  if (node.type !== 'MemberExpression') return
  const property = unwrap(node.property)
  return node.computed ? property.value : property.name
}

function isRuntimeLogger(expression) {
  const node = unwrap(expression)
  if (node.type === 'Identifier') return node.name === 'console'
  const name = memberName(node)
  if (name === 'console')
    return ['globalThis', 'window', 'global'].includes(unwrap(node.object).name)
  if (name !== 'logger') return false
  const object = unwrap(node.object)
  return [object.name, memberName(object)].includes('payload')
}

function isExempt(path) {
  return (
    bootstrap.has(path) ||
    /\.test\.(?:tsx?|mjs)$/u.test(path) ||
    /^src\/modules\/[^/]+\/server\/[^/]+\.cli\.ts$/u.test(path)
  )
}

const noServerConsole = defineRule({
  meta: {
    type: 'problem',
    docs: { description: 'Server runtime logging belongs in evlog wide events.' },
  },
  create(context) {
    const path = relative(context.cwd, context.filename).split(sep).join('/')
    if (!serverRuntime.some((pattern) => pattern.test(path))) return {}
    if (isExempt(path)) return {}
    return {
      MemberExpression(node) {
        if (isRuntimeLogger(unwrap(node.object)))
          context.report({ node, message: 'Emit or enrich a wide event via @/core/server/evlog.' })
      },
    }
  },
})

export default definePlugin({
  meta: { name: 'structure' },
  rules: { 'file-location': fileLocation, 'no-server-console': noServerConsole },
})
