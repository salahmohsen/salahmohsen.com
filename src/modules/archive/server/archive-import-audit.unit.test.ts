import { expect, it } from 'vitest'

import { buildPeopleMatcher } from '../model/people-matcher'
import { createAliasAudit } from './archive-import-audit'

it('attributes merged forms to their original owners without exposing their spelling', () => {
  const matcher = buildPeopleMatcher([
    { id: 1, name: 'Test Alpha', aliases: [], mergedInto: 2 },
    { id: 2, name: 'تجريبي', aliases: [], mergedInto: null },
  ])
  const audit = createAliasAudit(matcher)
  audit.entry(matcher.matchText('Test Alpha تجريبي Test Alpha'), 1)
  const summary = audit.summary()
  expect(summary.matchedPeople).toBe(1)
  expect(summary.topForms).toEqual([
    { person: 2, owner: 1, form: 0, tokens: 2, script: 'latin', hits: 2, entries: 1 },
    { person: 2, owner: 2, form: 0, tokens: 1, script: 'arabic', hits: 1, entries: 1 },
  ])
})
