import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_entries_correspondence_direction" AS ENUM('outbound', 'inbound', 'dialogue');
  CREATE TYPE "public"."enum__entries_v_version_correspondence_direction" AS ENUM('outbound', 'inbound', 'dialogue');
  ALTER TABLE "entries" ADD COLUMN "correspondence_direction" "enum_entries_correspondence_direction";
  ALTER TABLE "_entries_v" ADD COLUMN "version_correspondence_direction" "enum__entries_v_version_correspondence_direction";
  ALTER TABLE "life_events" ADD COLUMN "import_ref" varchar;
  CREATE UNIQUE INDEX "life_events_import_ref_idx" ON "life_events" USING btree ("import_ref");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DO $$
  DECLARE
    blockers text := '';
    n bigint;
  BEGIN
    LOCK TABLE "entries", "_entries_v", "life_events" IN ACCESS EXCLUSIVE MODE;
    SELECT count(*) INTO n FROM "entries" WHERE "correspondence_direction" IS NOT NULL; IF n > 0 THEN blockers := blockers || format(' entries(correspondence_direction)=%s', n); END IF;
    SELECT count(*) INTO n FROM "_entries_v" WHERE "version_correspondence_direction" IS NOT NULL; IF n > 0 THEN blockers := blockers || format(' _entries_v(version_correspondence_direction)=%s', n); END IF;
    SELECT count(*) INTO n FROM "life_events" WHERE "import_ref" IS NOT NULL; IF n > 0 THEN blockers := blockers || format(' life_events(import_ref)=%s', n); END IF;
    IF blockers <> '' THEN
      RAISE EXCEPTION 'cannot roll back archive_import_refs, non-empty:%. Remove or migrate listed rows before rolling back archive_import_refs', blockers;
    END IF;
  END $$;`)
  await db.execute(sql`
   DROP INDEX "life_events_import_ref_idx";
  ALTER TABLE "entries" DROP COLUMN "correspondence_direction";
  ALTER TABLE "_entries_v" DROP COLUMN "version_correspondence_direction";
  ALTER TABLE "life_events" DROP COLUMN "import_ref";
  DROP TYPE "public"."enum_entries_correspondence_direction";
  DROP TYPE "public"."enum__entries_v_version_correspondence_direction";`)
}
