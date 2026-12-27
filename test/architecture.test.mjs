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
const fixture = realpathSync(mkdtempSync(join(tmpdir(), 'architecture-')))
for (const file of ['.oxlintrc.json', 'tsconfig.json', 'tools']) {
  cpSync(join(project, file), join(fixture, file), { recursive: true })
}
symlinkSync(join(project, 'node_modules'), join(fixture, 'node_modules'))
after(() => rmSync(fixture, { recursive: true, force: true }))

const targets = [
  'src/app/route.tsx',
  'src/modules/notes/index.ts',
  'src/modules/notes/ui/card.tsx',
  'src/modules/notes/collections/index.ts',
  'src/modules/notes/collections/Notes.ts',
  'src/modules/journal/ui/entry.tsx',
  'src/modules/journal/model/kind.ts',
  'src/modules/journal/server/journal.functions.ts',
  'src/modules/journal/server/db.ts',
  'src/modules/journal/collections/index.ts',
  'src/core/collections/index.ts',
  'src/core/server/access.ts',
  'src/core/ui/shell.tsx',
  'src/shared/lib/slug.ts',
  'src/shared/ui/theme/skin.css',
  'src/components/arc/button.tsx',
  'src/components/sdk/strip.tsx',
  'src/lib/utils.ts',
  'src/payload-types.ts',
]

const ok = true
const no = false
const edges = {
  'src/app/case.tsx': [
    ['@/modules/notes', ok],
    ['@/modules/notes/ui/card', no],
    ['@/core/ui/shell', ok],
    ['@/shared/lib/slug', ok],
    ['@/components/arc/button', ok],
    ['@/components/sdk/strip', ok],
    ['@/lib/utils', ok],
    ['@/payload-types', ok],
    ['@payload-config', ok],
  ],
  'src/modules/journal/index.ts': [
    ['./ui/entry', ok],
    ['./model/kind', ok],
    ['./server/journal.functions', ok],
    ['./server/db', no],
    ['./collections', no],
  ],
  'src/modules/journal/ui/case.tsx': [
    ['../model/kind', ok],
    ['../server/journal.functions', ok],
    ['../server/db', no],
    ['../collections', no],
    ['@/modules/notes', ok],
    ['@/modules/notes/ui/card', no],
    ['@/core/ui/shell', ok],
    ['@/components/arc/button', ok],
    ['@/components/sdk/strip', ok],
    ['@/app/route', no],
    ['@payload-config', no],
  ],
  'src/modules/journal/model/case.ts': [
    ['./kind', ok],
    ['@/shared/lib/slug', ok],
    ['../ui/entry', no],
    ['@/core/ui/shell', no],
  ],
  'src/modules/journal/collections/case.ts': [
    ['../model/kind', ok],
    ['@/core/server/access', ok],
    ['../server/db', no],
    ['../ui/entry', no],
  ],
  'src/modules/journal/server/case.ts': [
    ['./db', ok],
    ['../collections', ok],
    ['../model/kind', ok],
    ['@payload-config', ok],
    ['../ui/entry', no],
  ],
  'src/payload.config.ts': [
    ['@/modules/notes/collections', ok],
    ['@/core/collections', ok],
    ['@/modules/notes', no],
    ['@/modules/notes/collections/Notes', no],
  ],
  'src/core/ui/case.tsx': [
    ['@/core/server/access', ok],
    ['@/shared/lib/slug', ok],
    ['@/components/arc/button', ok],
    ['@/modules/notes', no],
    ['@/app/route', no],
  ],
  'src/shared/lib/case.ts': [
    ['./slug', ok],
    ['@/lib/utils', ok],
    ['@/core/ui/shell', no],
    ['@/components/arc/button', no],
  ],
  'src/lib/case.ts': [
    ['./utils', ok],
    ['@/shared/lib/slug', no],
  ],
  'src/components/arc/case.tsx': [
    ['./button', ok],
    ['@/lib/utils', ok],
    ['@/components/sdk/strip', no],
    ['@/shared/lib/slug', no],
  ],
  'src/components/arc/case.browser.test.tsx': [
    ['../../shared/ui/theme/skin.css', ok],
    ['@/shared/lib/slug', no],
  ],
  'src/components/sdk/case.tsx': [
    ['./strip', ok],
    ['@/components/arc/button', ok],
    ['@/shared/lib/slug', no],
  ],
  'src/router.tsx': [
    ['@/app/route', ok],
    ['@/modules/notes', no],
  ],
}

function lint(files) {
  for (const [path, source] of Object.entries(files)) {
    mkdirSync(dirname(join(fixture, path)), { recursive: true })
    writeFileSync(join(fixture, path), source)
  }
  const result = spawnSync(
    join(fixture, 'node_modules/.bin/oxlint'),
    ['--format=unix', ...Object.keys(files)],
    { cwd: fixture, encoding: 'utf8' },
  )
  for (const path of Object.keys(files)) rmSync(join(fixture, path))
  assert.ok(result.status === 0 || result.status === 1, `oxlint crashed: ${result.stderr}`)
  return result.stdout.split('\n')
}

const findings = (lines, path, rule) =>
  lines.filter((line) => line.startsWith(`${path}:`) && line.includes(rule))

const lineOf = (finding) => Number(finding.split(':')[1])

test('imports follow the layer and module boundaries', () => {
  const importers = Object.fromEntries(
    Object.entries(edges).map(([path, imports]) => [
      path,
      imports.map(([specifier], index) => `import * as i${index} from '${specifier}'\n`).join(''),
    ]),
  )
  const lines = lint({
    ...Object.fromEntries(targets.map((path) => [path, "export const value = 'value'\n"])),
    ...importers,
  })
  const wrong = Object.entries(edges).flatMap(([path, imports]) => {
    const blockedLines = new Set(findings(lines, path, 'boundaries(dependencies)').map(lineOf))
    return imports
      .filter(([, allowed], index) => allowed === blockedLines.has(index + 1))
      .map(
        ([specifier, allowed]) =>
          `${path} → ${specifier} should be ${allowed ? 'allowed' : 'blocked'}`,
      )
  })
  assert.deepEqual(wrong, [])
})

test('Arc appearance stays in Arc props and ui-sdk stays behind its wrappers', () => {
  const app = 'src/app/case.tsx'
  const sdk = 'src/components/sdk/case.tsx'
  const lines = lint({
    'src/components/arc/button.tsx': 'export const Button = () => null\n',
    [app]: [
      "import { Button } from '@/components/arc/button'",
      "import { Toggle } from '@ui-sdk/react'",
      'export const A = () => <Button className="bg-red-500" />',
      'export const B = () => <div className="w-[13px]" />',
      'export const C = Toggle',
      '',
    ].join('\n'),
    [sdk]: "import { Toggle } from '@ui-sdk/react'\nexport const C = Toggle\n",
  })
  assert.equal(findings(lines, app, 'shadcn(no-restyle)').length, 1)
  assert.equal(findings(lines, app, 'shadcn(no-arbitrary-values)').length, 1)
  assert.equal(findings(lines, app, 'no-restricted-imports').length, 1)
  assert.deepEqual(findings(lines, sdk, 'no-restricted-imports'), [])
})

test('server logs use wide events outside bootstrap, CLIs and tests', () => {
  const blocked = [
    'src/core/server/job.ts',
    'src/core/collections/item.ts',
    'src/modules/notes/server/run.ts',
    'src/modules/notes/collections/item.ts',
    'src/app/_payload/api.$.ts',
    'src/app/_payload/server.functions.ts',
    'src/app/api/health.ts',
    'src/payload.config.ts',
  ]
  const allowed = [
    'src/core/server/evlog.ts',
    'src/core/server/start.mjs',
    'src/app/_frontend/page.tsx',
    'src/modules/notes/server/import.cli.ts',
    'src/modules/notes/ui/card.tsx',
    'src/modules/notes/server/run.unit.test.ts',
  ]
  const calls = [
    'console.log()',
    'console.warn()',
    "console['error']()",
    'globalThis.console.info()',
    'window.console.debug()',
    'req.payload.logger.error()',
    'console?.warn()',
  ]
  const typedCalls = [...calls, 'req.payload!.logger.error()', '(console as Console).error()']
  const lines = lint(
    Object.fromEntries(
      [...blocked, ...allowed].map((path) => [
        path,
        (path.endsWith('.mjs') ? calls : typedCalls).join(';\n'),
      ]),
    ),
  )
  for (const path of [...blocked, ...allowed]) {
    const actual = findings(lines, path, 'structure(no-server-console)').map(lineOf)
    assert.deepEqual(actual, blocked.includes(path) ? typedCalls.map((_, i) => i + 1) : [], path)
  }
})

test('every source file lives in an allowed home', () => {
  const strays = [
    'src/stray/file.ts',
    'src/modules/notes/helpers/file.ts',
    'src/modules/notes/file.ts',
    'src/core/file.ts',
    'src/lib/new-helper.ts',
    'src/components/new-widget.tsx',
  ]
  const homes = ['src/migrations/20260101_init.ts', 'src/modules/notes/model/file.ts']
  const lines = lint(
    Object.fromEntries(
      [...strays, ...homes].map((path) => [path, "export const value = 'value'\n"]),
    ),
  )
  for (const path of strays) {
    assert.equal(findings(lines, path, 'structure(file-location)').length, 1, path)
  }
  for (const path of homes) {
    assert.deepEqual(findings(lines, path, 'structure(file-location)'), [], path)
  }
})
