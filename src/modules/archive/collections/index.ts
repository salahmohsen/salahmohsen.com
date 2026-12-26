import type { McpCollectionTool } from '@/core/collections'

import { ArchiveProfile } from './ArchiveProfile'
import { Claims } from './Claims'
import { Connections } from './Connections'
import { CreativeSeeds } from './CreativeSeeds'
import { Discoveries } from './Discoveries'
import { Encounters } from './Encounters'
import { Entries } from './Entries'
import { Inquiries } from './Inquiries'
import { LifeEvents } from './LifeEvents'
import { Mentions } from './Mentions'
import { People } from './People'
import { Projects } from './Projects'
import { Sources } from './Sources'

export { addClaimSearchIndexes } from './claims-search-indexes'
export { archivePrompts } from './mcp/prompts'
export { invitationEndpoint } from './access/invitation'
export { telegramEndpoint } from './access/telegram'
export { discoveryEndpoint } from './access/review'
export { archiveSynthesisTools } from './mcp/tools'
export { readingEndpoint } from './reading'
export { browseEndpoints } from './browse'
export { captureEndpoint } from './capture'
export { firecrawl, providerEndpoints } from './providers/endpoints'
export { conversationEndpoints } from './conversation/endpoints'
export { privateBroker } from './conversation/broker'
export { workerEndpoints } from './worker/endpoints'

export const collections = [
  Entries,
  Sources,
  Encounters,
  Inquiries,
  Projects,
  People,
  LifeEvents,
  Claims,
  Mentions,
  Connections,
  CreativeSeeds,
  Discoveries,
]

export const globals = [ArchiveProfile]

const read: McpCollectionTool[] = ['find', 'count']

/** The only MCP tools agents get on archive collections; every other collection tool stays denied. */
export const archiveMcpTools: Record<string, McpCollectionTool[]> = {
  [Entries.slug]: read,
  [Sources.slug]: read,
  [People.slug]: read,
  [LifeEvents.slug]: read,
  [Claims.slug]: read,
  [Mentions.slug]: read,
  [Connections.slug]: read,
  [CreativeSeeds.slug]: read,
}
