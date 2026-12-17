import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

import { normalizeArabicSearch } from '../modules/archive/model/arabic-search'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_creative_seeds_seed_type" RENAME VALUE 'stale-spark' TO 'recurrence';
  ALTER TYPE "public"."enum__creative_seeds_v_version_seed_type" RENAME VALUE 'stale-spark' TO 'recurrence';`)
  const { rows } = await db.execute<{ id: number; statement: string }>(
    sql`SELECT "id", "statement" FROM "claims" WHERE "search_index_normalized_arabic" IS NULL`,
  )
  for (const { id, statement } of rows) {
    await db.execute(
      sql`UPDATE "claims" SET "search_index_normalized_arabic" = ${normalizeArabicSearch(statement)} WHERE "id" = ${id}`,
    )
  }
  await db.execute(sql`
   UPDATE "claims" SET "search_index_english_pivot" = normalize("search_index_english_pivot", NFKC)
    WHERE "search_index_english_pivot" IS NOT NULL;
  CREATE INDEX "claims_search_index_normalized_arabic_trgm_idx" ON "claims" USING gin ("search_index_normalized_arabic" gin_trgm_ops);
  CREATE INDEX "claims_search_index_english_pivot_trgm_idx" ON "claims" USING gin ("search_index_english_pivot" gin_trgm_ops);`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP INDEX IF EXISTS "claims_search_index_english_pivot_trgm_idx";
  DROP INDEX IF EXISTS "claims_search_index_normalized_arabic_trgm_idx";
  ALTER TYPE "public"."enum__creative_seeds_v_version_seed_type" RENAME VALUE 'recurrence' TO 'stale-spark';
  ALTER TYPE "public"."enum_creative_seeds_seed_type" RENAME VALUE 'recurrence' TO 'stale-spark';`)
}
