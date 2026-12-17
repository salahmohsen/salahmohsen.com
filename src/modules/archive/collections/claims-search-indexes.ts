import type { PostgresAdapterArgs } from '@payloadcms/db-postgres'
import { index, vector } from '@payloadcms/db-postgres/drizzle/pg-core'

import { claimEmbeddingDimensions } from '../model/claim-embedding'

type SchemaHook = NonNullable<PostgresAdapterArgs['afterSchemaInit']>[number]

/** Adds the `claims.embedding` pgvector column with its cosine HNSW index, and the trigram GIN indexes behind lexical claim search, which Payload fields cannot express. */
export const addClaimSearchIndexes: SchemaHook = ({ extendTable, schema }) => {
  const table = schema.tables.claims
  if (!table) throw new Error('The claims table is missing from the schema')
  extendTable({
    table,
    columns: { embedding: vector('embedding', { dimensions: claimEmbeddingDimensions }) },
    extraConfig: (self) => ({
      embeddingIdx: index('claims_embedding_idx').using(
        'hnsw',
        self.embedding.op('vector_cosine_ops'),
      ),
      arabicTrgmIdx: index('claims_search_index_normalized_arabic_trgm_idx').using(
        'gin',
        self.searchIndex_normalizedArabic.op('gin_trgm_ops'),
      ),
      pivotTrgmIdx: index('claims_search_index_english_pivot_trgm_idx').using(
        'gin',
        self.searchIndex_englishPivot.op('gin_trgm_ops'),
      ),
    }),
  })
  return schema
}
