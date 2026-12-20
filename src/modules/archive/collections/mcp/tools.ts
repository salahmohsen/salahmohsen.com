import { commitEntryExtraction } from './commit-entry-extraction'
import { discoveryTools } from './discovery-tools'
import { exploreEvidence, readOriginalContext } from './evidence'
import { invitedKnowledge } from './invited-knowledge'
import { proposeSeedQuestions } from './propose-seed-questions'
import { retrieveClaimCandidates } from './retrieve-claim-candidates'
import { scoreCreativeSeeds } from './score-creative-seeds'
import { voyageEmbedder, type VoyageConfig } from '../providers/voyage'

/** Archive reads and synthesis tools, embedding with Voyage through `voyage`. Keys are the MCP tool names. */
export const archiveSynthesisTools = (voyage: VoyageConfig) => {
  const embed = voyageEmbedder(voyage)
  return {
    read_original_context: readOriginalContext,
    explore_evidence: exploreEvidence,
    retrieve_claim_candidates: retrieveClaimCandidates(embed),
    commit_entry_extraction: commitEntryExtraction(embed),
    score_creative_seeds: scoreCreativeSeeds,
    propose_seed_questions: proposeSeedQuestions,
    ...discoveryTools,
    invited_knowledge: invitedKnowledge,
  }
}
