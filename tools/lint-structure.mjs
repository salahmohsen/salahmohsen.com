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

export default definePlugin({
  meta: { name: 'structure' },
  rules: { 'file-location': fileLocation },
})
