import type { PostgresAdapterArgs } from '@payloadcms/db-postgres'
import { index, vector } from '@payloadcms/db-postgres/drizzle/pg-core'

const claimEmbeddingDimensions = 1024

type SchemaHook = NonNullable<PostgresAdapterArgs['afterSchemaInit']>[number]

/** Adds the `claims.embedding` pgvector column and its cosine HNSW index, which Payload fields cannot express. */
export const addClaimEmbedding: SchemaHook = ({ extendTable, schema }) => {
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
    }),
  })
  return schema
}
