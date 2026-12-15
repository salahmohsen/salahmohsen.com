import * as migration_20261214_184756_initial from './20261214_184756_initial'
import * as migration_20261215_091817_r2_storage_and_private_media from './20261215_091817_r2_storage_and_private_media'
import * as migration_20261215_173728_localize_media_en_ar from './20261215_173728_localize_media_en_ar'

export const migrations = [
  {
    up: migration_20261214_184756_initial.up,
    down: migration_20261214_184756_initial.down,
    name: '20261214_184756_initial',
  },
  {
    up: migration_20261215_091817_r2_storage_and_private_media.up,
    down: migration_20261215_091817_r2_storage_and_private_media.down,
    name: '20261215_091817_r2_storage_and_private_media',
  },
  {
    up: migration_20261215_173728_localize_media_en_ar.up,
    down: migration_20261215_173728_localize_media_en_ar.down,
    name: '20261215_173728_localize_media_en_ar',
  },
]
