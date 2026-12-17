import { commitEntryExtraction } from './commit-entry-extraction'
import { proposeSeedQuestions } from './propose-seed-questions'
import { retrieveClaimCandidates } from './retrieve-claim-candidates'
import { scoreCreativeSeeds } from './score-creative-seeds'
import { voyageEmbedder, type VoyageConfig } from './voyage'

/** The four archive synthesis tools, embedding with Voyage through `voyage`. Keys are the MCP tool names. */
export const archiveSynthesisTools = (voyage: VoyageConfig) => {
  const embed = voyageEmbedder(voyage)
  return {
    retrieve_claim_candidates: retrieveClaimCandidates(embed),
    commit_entry_extraction: commitEntryExtraction(embed),
    score_creative_seeds: scoreCreativeSeeds,
    propose_seed_questions: proposeSeedQuestions,
  }
}
