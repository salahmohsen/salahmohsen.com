import { Agents } from './Agents'
import { Folders } from './Folders'
import { localization } from './localization'
import { mcpConfig } from './mcp'
import { Media } from './Media'
import { PrivateMedia } from './PrivateMedia'
import { Tags } from './Tags'
import { Users } from './Users'

export { localization, mcpConfig, PrivateMedia, Users }
export const collections = [Users, Agents, Media, PrivateMedia, Folders, Tags]
