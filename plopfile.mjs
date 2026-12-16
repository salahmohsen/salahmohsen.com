import { spawnSync } from 'node:child_process'

const template = (file) => `tools/plop/module/${file}.hbs`
const moduleDir = 'src/modules/{{kebabCase name}}'

const run =
  (command, args, env = {}) =>
  () => {
    const result = spawnSync(command, args, { encoding: 'utf8', env: { ...process.env, ...env } })
    if (result.status !== 0)
      throw new Error(`${command} ${args.join(' ')} failed:\n${result.stdout}${result.stderr}`)
    return `${command} ${args.join(' ')}`
  }

/** @param {import('plop').NodePlopAPI} plop */
export default function generators(plop) {
  plop.setGenerator('module', {
    description:
      'A new module: collection, server function, page, route, wired into payload.config.ts',
    prompts: [
      {
        type: 'input',
        name: 'name',
        message: 'Module name (kebab case, e.g. reading-list)',
        validate: (name) => /^[a-z][a-z0-9-]*$/.test(name) || 'Use kebab case: reading-list',
      },
    ],
    actions: [
      { type: 'add', path: `${moduleDir}/index.ts`, templateFile: template('index.ts') },
      {
        type: 'add',
        path: `${moduleDir}/collections/{{pascalCase name}}.ts`,
        templateFile: template('collection.ts'),
      },
      {
        type: 'add',
        path: `${moduleDir}/collections/index.ts`,
        templateFile: template('collections-index.ts'),
      },
      {
        type: 'add',
        path: `${moduleDir}/server/{{kebabCase name}}.functions.ts`,
        templateFile: template('functions.ts'),
      },
      {
        type: 'add',
        path: `${moduleDir}/ui/{{kebabCase name}}-page.tsx`,
        templateFile: template('page.tsx'),
      },
      {
        type: 'add',
        path: 'src/app/_frontend/{{kebabCase name}}.tsx',
        templateFile: template('route.tsx'),
      },
      {
        type: 'modify',
        path: 'src/payload.config.ts',
        pattern: /(\nconst dirname)/,
        template:
          "import { collections as {{camelCase name}}Collections } from './modules/{{kebabCase name}}/collections'\n$1",
      },
      {
        type: 'modify',
        path: 'src/payload.config.ts',
        pattern: /(const collections = \[[\s\S]*?),?\s*\]/,
        template: '$1, ...{{camelCase name}}Collections]',
      },
      run('pnpm', ['generate:types'], { IS_BUILD: 'true' }),
      run('pnpm', ['exec', 'oxfmt', 'src/payload.config.ts', 'src/modules', 'src/app/_frontend']),
      () =>
        'Next: run `pnpm build` (or keep `pnpm dev` running) so src/routeTree.gen.ts picks up the route, then `pnpm db:migrate:create` and `pnpm check`.',
    ],
  })
}
