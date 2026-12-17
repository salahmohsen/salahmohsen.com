import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_creative_seeds_seed_type" RENAME VALUE 'stale-spark' TO 'recurrence';
  ALTER TYPE "public"."enum__creative_seeds_v_version_seed_type" RENAME VALUE 'stale-spark' TO 'recurrence';
  CREATE INDEX "claims_search_index_normalized_arabic_trgm_idx" ON "claims" USING gin ("search_index_normalized_arabic" gin_trgm_ops);
  CREATE INDEX "claims_search_index_english_pivot_trgm_idx" ON "claims" USING gin ("search_index_english_pivot" gin_trgm_ops);`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP INDEX IF EXISTS "claims_search_index_english_pivot_trgm_idx";
  DROP INDEX IF EXISTS "claims_search_index_normalized_arabic_trgm_idx";
  ALTER TYPE "public"."enum__creative_seeds_v_version_seed_type" RENAME VALUE 'recurrence' TO 'stale-spark';
  ALTER TYPE "public"."enum_creative_seeds_seed_type" RENAME VALUE 'recurrence' TO 'stale-spark';`)
}
