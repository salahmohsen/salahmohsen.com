import { describe, expect, it } from 'vitest'

import { placeholderQuestion, reconcileSeeds, type ExistingSeed } from './seed-reconcile'
import type { SeedCandidate } from './seed-scoring'

const candidate = (overrides: Partial<SeedCandidate> = {}) =>
  ({
    seedType: 'tension',
    score: 3,
    lastActivityAt: 1000,
    claimIds: [1, 2],
    connectionIds: [10],
    sourceIds: [],
    supportingMentions: [1, 2],
    counterevidenceMentions: [],
    anchorClaimId: 1,
    ...overrides,
  }) satisfies SeedCandidate

const seed = (overrides: Partial<ExistingSeed> = {}) =>
  ({
    id: 7,
    seedType: 'tension',
    status: 'incubating',
    trashed: false,
    score: 3,
    lastActivityAt: 1000,
    claimIds: [1, 2],
    connectionIds: [10],
    sourceIds: [],
    supportingMentions: [1, 2],
    counterevidenceMentions: [],
    ...overrides,
  }) satisfies ExistingSeed

const statementOf = (id: number) => `statement ${id}`

describe('reconcileSeeds', () => {
  it('creates a seed with the anchor statement as its working question', () => {
    const plan = reconcileSeeds([candidate()], [], statementOf)
    expect(plan.creates).toEqual([
      {
        seedType: 'tension',
        score: 3,
        lastActivityAt: 1000,
        claimIds: [1, 2],
        connectionIds: [10],
        sourceIds: [],
        supportingMentions: [1, 2],
        counterevidenceMentions: [],
        workingQuestion: 'statement 1',
      },
    ])
  })

  it('refreshes score and activity and unions the links of an incubating match', () => {
    const plan = reconcileSeeds(
      [
        candidate({
          score: 4,
          lastActivityAt: 2000,
          claimIds: [2, 3],
          connectionIds: [11],
          sourceIds: [5],
          supportingMentions: [2, 3],
          counterevidenceMentions: [4],
        }),
      ],
      [seed({ claimIds: [1, 2, 3], connectionIds: [10] })],
      statementOf,
    )
    expect(plan.creates).toEqual([])
    expect(plan.updates).toEqual([
      {
        id: 7,
        score: 4,
        lastActivityAt: 2000,
        claimIds: [1, 2, 3],
        connectionIds: [10, 11],
        sourceIds: [5],
        supportingMentions: [2, 3],
        counterevidenceMentions: [4],
      },
    ])
  })

  it('skips ready and trashed seeds and creates no duplicate', () => {
    const plan = reconcileSeeds(
      [candidate(), candidate({ seedType: 'arc', claimIds: [5, 6] })],
      [
        seed({ status: 'ready' }),
        seed({ id: 8, seedType: 'arc', claimIds: [5, 6], trashed: true }),
      ],
      statementOf,
    )
    expect(plan).toEqual({ creates: [], updates: [], unchanged: 0, skippedCurated: 2 })
  })

  it('makes no update when nothing changed', () => {
    const plan = reconcileSeeds([candidate()], [seed()], statementOf)
    expect(plan).toEqual({ creates: [], updates: [], unchanged: 1, skippedCurated: 0 })
  })

  it('keeps the highest score when several candidates match one seed', () => {
    const plan = reconcileSeeds(
      [candidate({ score: 2 }), candidate({ score: 5, claimIds: [1, 2, 3] })],
      [seed({ score: 1 })],
      statementOf,
    )
    expect(plan.updates).toMatchObject([{ id: 7, score: 5, claimIds: [1, 2, 3] }])
  })

  it('merges a later candidate into a seed created earlier in the same run', () => {
    const plan = reconcileSeeds(
      [candidate({ score: 3 }), candidate({ score: 4, claimIds: [1, 2, 3], connectionIds: [11] })],
      [],
      statementOf,
    )
    expect(plan.creates).toHaveLength(1)
    expect(plan.creates[0]).toMatchObject({
      score: 4,
      claimIds: [1, 2, 3],
      connectionIds: [10, 11],
    })
  })

  it('does not match below half overlap or across types', () => {
    const plan = reconcileSeeds(
      [candidate({ claimIds: [1, 9, 10] }), candidate({ seedType: 'arc' })],
      [seed()],
      statementOf,
    )
    expect(plan.creates).toHaveLength(2)
  })
})

describe('placeholderQuestion', () => {
  it('trims short statements', () => {
    expect(placeholderQuestion('  hello  ')).toBe('hello')
  })

  it('cuts at 199 graphemes plus an ellipsis without splitting Arabic clusters', () => {
    const letter = 'لَ'
    const cut = placeholderQuestion(letter.repeat(250))
    expect([
      ...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(cut),
    ]).toHaveLength(200)
    expect(cut.endsWith('…')).toBe(true)
    expect(cut.slice(0, -1)).toBe(letter.repeat(199))
  })

  it('keeps exactly 200 graphemes whole', () => {
    expect(placeholderQuestion('x'.repeat(200))).toBe('x'.repeat(200))
  })
})
