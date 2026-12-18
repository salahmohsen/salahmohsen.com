import { getPayload } from 'payload'
import config from '../../src/payload.config.js'
import { plainTextToLexical } from '../../src/modules/archive/model/entry-text.js'

export const when = '2026-03-16'
export const quote = 'ضوء اصطناعي'
export const body = 'Before. ' + quote + '. After.'

export async function chapter(label: string, add: boolean) {
  const payload = await getPayload({ config })
  const options = { slug: 'archive-profile', overrideAccess: true } as const
  const { chapters } = await payload.findGlobal(options)
  const remaining = (chapters ?? []).filter((item) => item.label !== label)
  if (add) remaining.push({ label, startDate: when, endDate: when })
  if (add || remaining.length !== chapters?.length)
    await payload.updateGlobal({ ...options, data: { chapters: remaining } })
}

export const graph = async (tag: string, book: number) => {
  const payload = await getPayload({ config })
  const entry = await payload.create({
    overrideAccess: true,
    collection: 'entries',
    data: {
      kind: 'note',
      title: 'Graph ' + tag,
      occurredAt: when,
      body: plainTextToLexical(body) as never,
    },
  })
  const side = async (stance: 'reject' | 'hunch') => {
    const claim = await payload.create({
      overrideAccess: true,
      collection: 'claims',
      data: { kind: 'claim', statement: stance + tag, language: 'mixed' },
    })
    const mention = await payload.create({
      overrideAccess: true,
      collection: 'mentions',
      data: {
        entry: entry.id,
        claim: claim.id,
        voiceType: 'source',
        source: book,
        speakerLabel: 'Synthetic speaker',
        stance,
        verbatimExcerpt: quote,
        engine: { inputFingerprint: entry.processing?.contentFingerprint },
      },
    })
    return { claim: claim.id, mention: mention.id }
  }
  const left = await side('hunch')
  const right = await side('reject')
  const edge = await payload.create({
    overrideAccess: true,
    collection: 'connections',
    data: {
      sourceClaim: left.claim,
      targetClaim: right.claim,
      type: 'tension',
      qualification: 'Limited scope',
    },
  })
  const seed = await payload.create({
    overrideAccess: true,
    collection: 'creative-seeds',
    data: {
      workingQuestion: 'Synthetic? ' + tag,
      seedType: 'tension',
      connections: [edge.id],
      supportingMentions: [left.mention],
      counterevidenceMentions: [right.mention],
      claims: [left.claim],
      sources: [book],
      riffs: [entry.id],
    },
  })
  return { entry: entry.id, left, edge: edge.id, seed: seed.id }
}
