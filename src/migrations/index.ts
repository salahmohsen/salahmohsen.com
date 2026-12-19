import * as migration_20261214_184756_initial from './20261214_184756_initial'
import * as migration_20261215_091817_r2_storage_and_private_media from './20261215_091817_r2_storage_and_private_media'
import * as migration_20261215_173728_localize_media_en_ar from './20261215_173728_localize_media_en_ar'
import * as migration_20261216_222621_pg18_pgvector_agents from './20261216_222621_pg18_pgvector_agents'
import * as migration_20261216_230610_archive_collections from './20261216_230610_archive_collections'
import * as migration_20261217_020744_archive_lexical_and_schema_polish from './20261217_020744_archive_lexical_and_schema_polish'
import * as migration_20261217_042647_archive_mcp_tools from './20261217_042647_archive_mcp_tools'
import * as migration_20261217_064723_archive_import_refs from './20261217_064723_archive_import_refs'
import * as migration_20261217_151044_archive_correspondence_threads from './20261217_151044_archive_correspondence_threads'
import * as migration_20261218_150516_archive_works_and_encounters from './20261218_150516_archive_works_and_encounters'
import * as migration_20261219_042019_discoveries from './20261219_042019_discoveries'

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
  {
    up: migration_20261216_222621_pg18_pgvector_agents.up,
    down: migration_20261216_222621_pg18_pgvector_agents.down,
    name: '20261216_222621_pg18_pgvector_agents',
  },
  {
    up: migration_20261216_230610_archive_collections.up,
    down: migration_20261216_230610_archive_collections.down,
    name: '20261216_230610_archive_collections',
  },
  {
    up: migration_20261217_020744_archive_lexical_and_schema_polish.up,
    down: migration_20261217_020744_archive_lexical_and_schema_polish.down,
    name: '20261217_020744_archive_lexical_and_schema_polish',
  },
  {
    up: migration_20261217_042647_archive_mcp_tools.up,
    down: migration_20261217_042647_archive_mcp_tools.down,
    name: '20261217_042647_archive_mcp_tools',
  },
  {
    up: migration_20261217_064723_archive_import_refs.up,
    down: migration_20261217_064723_archive_import_refs.down,
    name: '20261217_064723_archive_import_refs',
  },
  {
    up: migration_20261217_151044_archive_correspondence_threads.up,
    down: migration_20261217_151044_archive_correspondence_threads.down,
    name: '20261217_151044_archive_correspondence_threads',
  },
  {
    up: migration_20261218_150516_archive_works_and_encounters.up,
    down: migration_20261218_150516_archive_works_and_encounters.down,
    name: '20261218_150516_archive_works_and_encounters',
  },
  {
    up: migration_20261219_042019_discoveries.up,
    down: migration_20261219_042019_discoveries.down,
    name: '20261219_042019_discoveries',
  },
]
