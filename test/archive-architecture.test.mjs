import assert from 'node:assert/strict'
import { test } from 'node:test'
import { archiveFiles, violations } from '../tools/archive-boundaries.mjs'

test('archive dependency and privilege contracts', () =>
  assert.deepEqual(violations(archiveFiles()), []))
const reader = 'collections/conversation/answer'
const fixtures = [
  [reader, "import '../db'"],
  [reader, "import {getPayload} from 'payload'"],
  [reader, 'const {payload: p} = req'],
  [reader, "req.payload.find({collection: 'entries'})"],
  [reader, "req['payload'].create({})"],
  ['collections/worker/job', "import '../access/trust'"],
  ['collections/mcp/tools', "import '@/modules/archive/collections/access/trust'"],
  [reader, "export * from '@/modules/archive/collections/knowledge/extraction-writes'"],
  [reader, "import('../worker/queue')"],
  [reader, "import '../providers/endpoints'"],
  [reader, "import '../access/originals'"],
  [reader, 'req.payload.find({overrideAccess:true})'],
  [reader, 'req.payload.db.execute(query)'],
  ['collections/worker/job', "import '../mcp/tools'"],
  ['collections/mcp/read', "import '@/modules/archive/collections/worker/reading'"],
  ['collections/knowledge/graph', "import '../providers/voyage'"],
  ['server/archive-import-step', "import '../collections/worker/reading'"],
  ['server/partner-relay', "import './archive-import'"],
]
for (const [file, source] of fixtures)
  test(file + ' rejects ' + source, () => assert.equal(violations([[file, source]]).length, 1))
test('mixed alias and relative cycle', () =>
  assert.deepEqual(
    violations([
      ['model/a', "import './b'"],
      ['model/b', "export * from '@/modules/archive/model/a'"],
    ]),
    ['cycle through model/a'],
  ))
test('scoped interface and signed worker dependencies', () =>
  assert.deepEqual(
    violations([
      [reader, "import '../access/read'"],
      [reader, "import type {PayloadRequest} from 'payload'\nreq.payload.auth({headers})"],
      ['collections/worker/reading', "import '@/modules/archive/collections/knowledge/grounded'"],
    ]),
    [],
  ))
