import { describe, expect, it } from 'vitest'

import { planExtraction, type ExtractionInput } from './extraction-plan'

const bodyText = '## عنوان\n> قال لي إنه سيأتي غدا\n- أول خطوة\nI changed my mind about the school.'

const claim = (tempKey: string) => ({
  tempKey,
  kind: 'claim' as const,
  statement: `statement ${tempKey}`,
  language: 'en' as const,
  englishPivot: `pivot ${tempKey}`,
})

const self = (claimRef: ExtractionInput['mentionsToCreate'][number]['claim']) => ({
  claim: claimRef,
  verbatimExcerpt: 'I changed my mind about the school.',
  voiceType: 'self' as const,
})

const batch = (overrides: Partial<ExtractionInput> = {}) =>
  ({
    claimsToCreate: [],
    mentionsToCreate: [],
    connectionsToCreate: [],
    lifeEventsToPropose: [],
    ...overrides,
  }) satisfies ExtractionInput

const codes = (input: ExtractionInput) =>
  planExtraction(input, bodyText).problems.map(({ code, path }) => ({ code, path }))

describe('planExtraction problems', () => {
  it.each([
    '> First sentence. I moved.',
    '“First sentence. I moved. Last.”',
    '«First sentence.\nI moved.\nLast.»',
    '"First sentence. I moved. Last."',
  ])('rejects a quoted second sentence as self in %s', (text) => {
    const input = batch({
      mentionsToCreate: [{ ...self({ claimId: 1 }), verbatimExcerpt: 'I moved.' }],
    })
    const original = { kind: 'reflection', messages: [] }
    expect(planExtraction(input, text, original).problems.map((p) => p.code)).toContain(
      'unattributed-passage',
    )
    expect(planExtraction(input, '“First sentence.”\nI moved.', original).problems).toEqual([])
  })
  it('accepts a consistent batch', () => {
    const result = planExtraction(
      batch({ claimsToCreate: [claim('a')], mentionsToCreate: [self({ tempKey: 'a' })] }),
      bodyText,
    )
    expect(result.problems).toEqual([])
    expect(result.invalidExcerpts).toEqual([])
  })

  it('flags a repeated tempKey on the second claim', () => {
    expect(
      codes(
        batch({
          claimsToCreate: [claim('a'), claim('a')],
          mentionsToCreate: [self({ tempKey: 'a' })],
        }),
      ),
    ).toEqual([{ code: 'duplicate-temp-key', path: ['claimsToCreate', 1, 'tempKey'] }])
  })

  it('flags unknown tempKeys in mentions and connections', () => {
    expect(
      codes(
        batch({
          claimsToCreate: [claim('a')],
          mentionsToCreate: [self({ tempKey: 'a' }), self({ tempKey: 'ghost' })],
          connectionsToCreate: [
            { source: { tempKey: 'a' }, target: { tempKey: 'nope' }, type: 'supports' },
          ],
        }),
      ),
    ).toEqual([
      { code: 'unknown-temp-key', path: ['mentionsToCreate', 1, 'claim', 'tempKey'] },
      { code: 'unknown-temp-key', path: ['connectionsToCreate', 0, 'target', 'tempKey'] },
    ])
  })

  it('flags a self loop by tempKey and by claimId', () => {
    expect(
      codes(
        batch({
          claimsToCreate: [claim('a')],
          mentionsToCreate: [self({ tempKey: 'a' })],
          connectionsToCreate: [
            { source: { tempKey: 'a' }, target: { tempKey: 'a' }, type: 'supports' },
            { source: { claimId: 7 }, target: { claimId: 7 }, type: 'recurs' },
          ],
        }),
      ),
    ).toEqual([
      { code: 'self-loop', path: ['connectionsToCreate', 0, 'target'] },
      { code: 'self-loop', path: ['connectionsToCreate', 1, 'target'] },
    ])
  })

  it('flags a new claim with no mention', () => {
    expect(
      codes(
        batch({
          claimsToCreate: [claim('a'), claim('b')],
          mentionsToCreate: [self({ tempKey: 'a' })],
        }),
      ),
    ).toEqual([{ code: 'claim-without-mention', path: ['claimsToCreate', 1, 'tempKey'] }])
  })

  it.each([
    ['self with a source', { voiceType: 'self', sourceId: 1 }],
    ['self with a speaker', { voiceType: 'self', speakerLabel: 'x' }],
    ['source without a source', { voiceType: 'source' }],
    ['source with a person', { voiceType: 'source', sourceId: 1, personId: 2 }],
    ['external person without anyone', { voiceType: 'external-person' }],
    ['external person with a source', { voiceType: 'external-person', personId: 2, sourceId: 1 }],
  ] as const)('flags a voice mismatch: %s', (_name, voice) => {
    expect(
      codes(
        batch({
          claimsToCreate: [claim('a')],
          mentionsToCreate: [{ ...self({ tempKey: 'a' }), ...voice }],
        }),
      ),
    ).toEqual([{ code: 'voice-mismatch', path: ['mentionsToCreate', 0, 'voiceType'] }])
  })

  it('accepts valid source and external-person voices', () => {
    expect(
      codes(
        batch({
          claimsToCreate: [claim('a')],
          mentionsToCreate: [
            { ...self({ tempKey: 'a' }), voiceType: 'source', sourceId: 1 },
            { ...self({ tempKey: 'a' }), voiceType: 'external-person', speakerLabel: 'mum' },
            { ...self({ tempKey: 'a' }), voiceType: 'external-person', personId: 3 },
          ],
        }),
      ),
    ).toEqual([])
  })
})

describe('planExtraction excerpts', () => {
  it('requires exact unambiguous passages including quote markers and spacing', () => {
    const excerpt = (verbatimExcerpt: string) => ({
      ...self({ claimId: 1 }),
      verbatimExcerpt,
    })
    const result = planExtraction(
      batch({
        mentionsToCreate: [
          excerpt('قال لي إنه سيأتي غدا'),
          excerpt('never written'),
          excerpt('عنوان'),
          excerpt('أول خطوة'),
          excerpt('سيأتي   غدا'),
          excerpt('> قال لي إنه سيأتي غدا'),
        ],
      }),
      bodyText,
    )
    expect(result.invalidExcerpts).toEqual([
      { index: 0, excerpt: 'قال لي إنه سيأتي غدا' },
      { index: 1, excerpt: 'never written' },
      { index: 2, excerpt: 'عنوان' },
      { index: 3, excerpt: 'أول خطوة' },
      { index: 4, excerpt: 'سيأتي   غدا' },
    ])
  })

  it('treats a null body as containing nothing', () => {
    const result = planExtraction(batch({ mentionsToCreate: [self({ claimId: 1 })] }), null)
    expect(result.invalidExcerpts).toHaveLength(1)
  })
})

describe('planExtraction plan', () => {
  it('marks a connection intra-entry only when both ends have a mention in the batch', () => {
    const { plan } = planExtraction(
      batch({
        claimsToCreate: [claim('a'), claim('b')],
        mentionsToCreate: [self({ tempKey: 'a' }), self({ tempKey: 'b' }), self({ claimId: 5 })],
        connectionsToCreate: [
          { source: { tempKey: 'a' }, target: { tempKey: 'b' }, type: 'supports' },
          { source: { tempKey: 'a' }, target: { claimId: 5 }, type: 'tension' },
          { source: { tempKey: 'a' }, target: { claimId: 9 }, type: 'recurs', rationale: 'again' },
        ],
      }),
      bodyText,
    )
    expect(plan.connections.map(({ origin }) => origin)).toEqual([
      'intra-entry',
      'intra-entry',
      'cross-entry',
    ])
    expect(plan.connections[2]?.rationale).toBe('again')
  })

  it('embeds statement and English pivot, one per claim in order', () => {
    const { plan } = planExtraction(batch({ claimsToCreate: [claim('a'), claim('b')] }), bodyText)
    expect(plan.claims.map(({ embeddingText }) => embeddingText)).toEqual([
      'statement a\npivot a',
      'statement b\npivot b',
    ])
  })

  it('unions every referenced id once, sorted', () => {
    const { plan } = planExtraction(
      batch({
        mentionsToCreate: [
          { ...self({ claimId: 9 }), voiceType: 'source', sourceId: 4 },
          { ...self({ claimId: 3 }), voiceType: 'external-person', personId: 8 },
          { ...self({ claimId: 3 }), voiceType: 'source', sourceId: 4 },
        ],
        connectionsToCreate: [{ source: { claimId: 9 }, target: { claimId: 2 }, type: 'answers' }],
        lifeEventsToPropose: [
          { title: 'x', datePrecision: 'exact', peopleIds: [8, 6] },
          { title: 'y', datePrecision: 'year', peopleIds: [] },
        ],
      }),
      bodyText,
    )
    expect(plan.references).toEqual({ claimIds: [2, 3, 9], sourceIds: [4], personIds: [6, 8] })
  })
})
