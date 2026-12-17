import { Agents } from './Agents'
import { Folders } from './Folders'
import { localization } from './localization'
import { mcpConfig, type McpCollectionTool } from './mcp'
import { Media } from './Media'
import { PrivateMedia } from './PrivateMedia'
import { Tags } from './Tags'
import { Users } from './Users'

export { localization, mcpConfig, PrivateMedia, Users }
export { privateAccess } from '../server/access'
export type { McpCollectionTool }
export const collections = [Users, Agents, Media, PrivateMedia, Folders, Tags]
