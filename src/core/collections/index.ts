import { Folders } from './Folders'
import { localization } from './localization'
import { Media } from './Media'
import { PrivateMedia } from './PrivateMedia'
import { Tags } from './Tags'
import { Users } from './Users'

export { localization, PrivateMedia, Users }
export const collections = [Users, Media, PrivateMedia, Folders, Tags]
