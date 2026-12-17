import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM "entries")
      OR EXISTS (SELECT 1 FROM "_entries_v")
      OR EXISTS (SELECT 1 FROM "works")
      OR EXISTS (SELECT 1 FROM "claims_aliases")
      OR EXISTS (SELECT 1 FROM "life_events" WHERE "era" IS NOT NULL)
    THEN RAISE EXCEPTION 'archive tables must be empty before applying archive_lexical_and_schema_polish';
    END IF;
  END $$;
  CREATE TYPE "public"."enum_sources_type" AS ENUM('book', 'film', 'series', 'poem', 'essay', 'podcast', 'other');
  CREATE TYPE "public"."enum_sources_language" AS ENUM('ar-eg', 'ar-msa', 'en', 'mixed');
  CREATE TYPE "public"."enum_sources_status" AS ENUM('want', 'in-progress', 'finished', 'abandoned');
  ALTER TYPE "public"."enum_entries_kind" ADD VALUE 'note';
  ALTER TYPE "public"."enum__entries_v_version_kind" ADD VALUE 'note';
  CREATE TABLE "sources_aliases" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"value" varchar NOT NULL,
  	"_uuid" varchar
  );
  
  CREATE TABLE "sources" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"title" varchar NOT NULL,
  	"type" "enum_sources_type" NOT NULL,
  	"creator" varchar,
  	"language" "enum_sources_language",
  	"url" varchar,
  	"status" "enum_sources_status",
  	"needs_review" boolean DEFAULT false,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "sources_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"users_id" integer,
  	"agents_id" integer
  );
  
  CREATE TABLE "archive_profile_chapters" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"label" varchar NOT NULL,
  	"start_date" timestamp(3) with time zone NOT NULL,
  	"end_date" timestamp(3) with time zone,
  	"_uuid" varchar
  );
  
  ALTER TABLE "entries_rels" DROP CONSTRAINT "entries_rels_works_fk";
  
  ALTER TABLE "_entries_v_rels" DROP CONSTRAINT "_entries_v_rels_works_fk";
  
  ALTER TABLE "mentions" DROP CONSTRAINT "mentions_work_id_works_id_fk";
  
  ALTER TABLE "creative_seeds_rels" DROP CONSTRAINT "creative_seeds_rels_works_fk";
  
  ALTER TABLE "creative_seeds_rels" DROP CONSTRAINT "creative_seeds_rels_mentions_fk";
  
  ALTER TABLE "_creative_seeds_v_rels" DROP CONSTRAINT "_creative_seeds_v_rels_works_fk";
  
  ALTER TABLE "_creative_seeds_v_rels" DROP CONSTRAINT "_creative_seeds_v_rels_mentions_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_works_fk";
  
  ALTER TABLE "works_aliases" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "works" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "works_rels" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "claims_aliases" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "works_aliases" CASCADE;
  DROP TABLE "works" CASCADE;
  DROP TABLE "works_rels" CASCADE;
  DROP TABLE "claims_aliases" CASCADE;
  ALTER TABLE "mentions" ALTER COLUMN "voice_type" SET DATA TYPE text;
  DROP TYPE "public"."enum_mentions_voice_type";
  CREATE TYPE "public"."enum_mentions_voice_type" AS ENUM('self', 'source', 'external-person');
  ALTER TABLE "mentions" ALTER COLUMN "voice_type" SET DATA TYPE "public"."enum_mentions_voice_type" USING "voice_type"::"public"."enum_mentions_voice_type";
  DROP INDEX "entries_rels_works_id_idx";
  DROP INDEX "_entries_v_rels_works_id_idx";
  DROP INDEX "mentions_work_idx";
  DROP INDEX "creative_seeds_rels_works_id_idx";
  DROP INDEX "creative_seeds_rels_mentions_id_idx";
  DROP INDEX "_creative_seeds_v_rels_works_id_idx";
  DROP INDEX "_creative_seeds_v_rels_mentions_id_idx";
  DROP INDEX "payload_locked_documents_rels_works_id_idx";
  ALTER TABLE "entries" ALTER COLUMN "body" SET DATA TYPE jsonb USING "body"::jsonb;
  ALTER TABLE "_entries_v" ALTER COLUMN "version_body" SET DATA TYPE jsonb USING "version_body"::jsonb;
  ALTER TABLE "entries" ADD COLUMN "body_text" varchar;
  ALTER TABLE "entries" ADD COLUMN "written_at" timestamp(3) with time zone;
  ALTER TABLE "entries_rels" ADD COLUMN "sources_id" integer;
  ALTER TABLE "_entries_v" ADD COLUMN "version_body_text" varchar;
  ALTER TABLE "_entries_v" ADD COLUMN "version_written_at" timestamp(3) with time zone;
  ALTER TABLE "_entries_v_rels" ADD COLUMN "sources_id" integer;
  ALTER TABLE "mentions" ADD COLUMN "source_id" integer;
  ALTER TABLE "creative_seeds_rels" ADD COLUMN "sources_id" integer;
  ALTER TABLE "_creative_seeds_v_rels" ADD COLUMN "sources_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "sources_id" integer;
  ALTER TABLE "sources_aliases" ADD CONSTRAINT "sources_aliases_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "sources_rels" ADD CONSTRAINT "sources_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "sources_rels" ADD CONSTRAINT "sources_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "sources_rels" ADD CONSTRAINT "sources_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "archive_profile_chapters" ADD CONSTRAINT "archive_profile_chapters_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."archive_profile"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "sources_aliases_order_idx" ON "sources_aliases" USING btree ("_order");
  CREATE INDEX "sources_aliases_parent_id_idx" ON "sources_aliases" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "sources_aliases_parent_uuid_idx" ON "sources_aliases" USING btree ("_parent_id","_uuid");
  CREATE INDEX "sources_updated_at_idx" ON "sources" USING btree ("updated_at");
  CREATE INDEX "sources_created_at_idx" ON "sources" USING btree ("created_at");
  CREATE INDEX "sources_rels_order_idx" ON "sources_rels" USING btree ("order");
  CREATE INDEX "sources_rels_parent_idx" ON "sources_rels" USING btree ("parent_id");
  CREATE INDEX "sources_rels_path_idx" ON "sources_rels" USING btree ("path");
  CREATE INDEX "sources_rels_users_id_idx" ON "sources_rels" USING btree ("users_id");
  CREATE INDEX "sources_rels_agents_id_idx" ON "sources_rels" USING btree ("agents_id");
  CREATE INDEX "archive_profile_chapters_order_idx" ON "archive_profile_chapters" USING btree ("_order");
  CREATE INDEX "archive_profile_chapters_parent_id_idx" ON "archive_profile_chapters" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "archive_profile_chapters_parent_uuid_idx" ON "archive_profile_chapters" USING btree ("_parent_id","_uuid");
  ALTER TABLE "entries_rels" ADD CONSTRAINT "entries_rels_sources_fk" FOREIGN KEY ("sources_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_entries_v_rels" ADD CONSTRAINT "_entries_v_rels_sources_fk" FOREIGN KEY ("sources_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "mentions" ADD CONSTRAINT "mentions_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "creative_seeds_rels" ADD CONSTRAINT "creative_seeds_rels_sources_fk" FOREIGN KEY ("sources_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_creative_seeds_v_rels" ADD CONSTRAINT "_creative_seeds_v_rels_sources_fk" FOREIGN KEY ("sources_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_sources_fk" FOREIGN KEY ("sources_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "entries_rels_sources_id_idx" ON "entries_rels" USING btree ("sources_id");
  CREATE INDEX "_entries_v_rels_sources_id_idx" ON "_entries_v_rels" USING btree ("sources_id");
  CREATE INDEX "mentions_source_idx" ON "mentions" USING btree ("source_id");
  CREATE INDEX "creative_seeds_rels_sources_id_idx" ON "creative_seeds_rels" USING btree ("sources_id");
  CREATE INDEX "_creative_seeds_v_rels_sources_id_idx" ON "_creative_seeds_v_rels" USING btree ("sources_id");
  CREATE INDEX "payload_locked_documents_rels_sources_id_idx" ON "payload_locked_documents_rels" USING btree ("sources_id");
  ALTER TABLE "entries" DROP COLUMN "observed_at";
  ALTER TABLE "entries_rels" DROP COLUMN "works_id";
  ALTER TABLE "_entries_v" DROP COLUMN "version_observed_at";
  ALTER TABLE "_entries_v_rels" DROP COLUMN "works_id";
  ALTER TABLE "life_events" DROP COLUMN "era";
  ALTER TABLE "mentions" DROP COLUMN "work_id";
  ALTER TABLE "mentions" DROP COLUMN "observed_at";
  ALTER TABLE "mentions" DROP COLUMN "always_on_candidate";
  ALTER TABLE "creative_seeds_rels" DROP COLUMN "works_id";
  ALTER TABLE "creative_seeds_rels" DROP COLUMN "mentions_id";
  ALTER TABLE "_creative_seeds_v_rels" DROP COLUMN "works_id";
  ALTER TABLE "_creative_seeds_v_rels" DROP COLUMN "mentions_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "works_id";
  DROP TYPE "public"."enum_works_type";
  DROP TYPE "public"."enum_works_language";
  DROP TYPE "public"."enum_works_status";`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DO $$
  DECLARE
    blockers text := '';
    n bigint;
  BEGIN
    SELECT count(*) INTO n FROM "sources"; IF n > 0 THEN blockers := blockers || format(' sources=%s', n); END IF;
    SELECT count(*) INTO n FROM "sources_aliases"; IF n > 0 THEN blockers := blockers || format(' sources_aliases=%s', n); END IF;
    SELECT count(*) INTO n FROM "sources_rels"; IF n > 0 THEN blockers := blockers || format(' sources_rels=%s', n); END IF;
    SELECT count(*) INTO n FROM "archive_profile_chapters"; IF n > 0 THEN blockers := blockers || format(' archive_profile_chapters=%s', n); END IF;
    SELECT count(*) INTO n FROM "entries" WHERE "kind" = 'note'; IF n > 0 THEN blockers := blockers || format(' entries(kind=note)=%s', n); END IF;
    SELECT count(*) INTO n FROM "_entries_v" WHERE "version_kind" = 'note'; IF n > 0 THEN blockers := blockers || format(' _entries_v(version_kind=note)=%s', n); END IF;
    SELECT count(*) INTO n FROM "mentions" WHERE "voice_type" = 'source'; IF n > 0 THEN blockers := blockers || format(' mentions(voice_type=source)=%s', n); END IF;
    IF blockers <> '' THEN
      RAISE EXCEPTION 'cannot roll back archive_lexical_and_schema_polish, non-empty:%. Remove or migrate listed rows before rolling back archive_lexical_and_schema_polish', blockers;
    END IF;
  END $$;`)
  await db.execute(sql`
   CREATE TYPE "public"."enum_works_type" AS ENUM('book', 'film', 'series', 'poem', 'essay', 'podcast', 'other');
  CREATE TYPE "public"."enum_works_language" AS ENUM('ar-eg', 'ar-msa', 'en', 'mixed');
  CREATE TYPE "public"."enum_works_status" AS ENUM('want', 'in-progress', 'finished', 'abandoned');
  CREATE TABLE "works_aliases" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"value" varchar NOT NULL,
  	"_uuid" varchar
  );
  
  CREATE TABLE "works" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"title" varchar NOT NULL,
  	"type" "enum_works_type" NOT NULL,
  	"creator" varchar,
  	"language" "enum_works_language",
  	"url" varchar,
  	"status" "enum_works_status",
  	"needs_review" boolean DEFAULT false,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "works_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"users_id" integer,
  	"agents_id" integer
  );
  
  CREATE TABLE "claims_aliases" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"value" varchar NOT NULL,
  	"_uuid" varchar
  );
  
  ALTER TABLE "entries_rels" DROP CONSTRAINT "entries_rels_sources_fk";
  
  ALTER TABLE "_entries_v_rels" DROP CONSTRAINT "_entries_v_rels_sources_fk";
  
  ALTER TABLE "mentions" DROP CONSTRAINT "mentions_source_id_sources_id_fk";
  
  ALTER TABLE "creative_seeds_rels" DROP CONSTRAINT "creative_seeds_rels_sources_fk";
  
  ALTER TABLE "_creative_seeds_v_rels" DROP CONSTRAINT "_creative_seeds_v_rels_sources_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_sources_fk";
  
  ALTER TABLE "sources_aliases" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "sources" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "sources_rels" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "archive_profile_chapters" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "sources_aliases" CASCADE;
  DROP TABLE "sources" CASCADE;
  DROP TABLE "sources_rels" CASCADE;
  DROP TABLE "archive_profile_chapters" CASCADE;
  ALTER TABLE "entries" ALTER COLUMN "kind" SET DATA TYPE text;
  DROP TYPE "public"."enum_entries_kind";
  CREATE TYPE "public"."enum_entries_kind" AS ENUM('diary', 'reflection', 'dream', 'poem', 'correspondence');
  ALTER TABLE "entries" ALTER COLUMN "kind" SET DATA TYPE "public"."enum_entries_kind" USING "kind"::"public"."enum_entries_kind";
  ALTER TABLE "_entries_v" ALTER COLUMN "version_kind" SET DATA TYPE text;
  DROP TYPE "public"."enum__entries_v_version_kind";
  CREATE TYPE "public"."enum__entries_v_version_kind" AS ENUM('diary', 'reflection', 'dream', 'poem', 'correspondence');
  ALTER TABLE "_entries_v" ALTER COLUMN "version_kind" SET DATA TYPE "public"."enum__entries_v_version_kind" USING "version_kind"::"public"."enum__entries_v_version_kind";
  ALTER TABLE "mentions" ALTER COLUMN "voice_type" SET DATA TYPE text;
  DROP TYPE "public"."enum_mentions_voice_type";
  CREATE TYPE "public"."enum_mentions_voice_type" AS ENUM('self', 'work', 'external-person');
  ALTER TABLE "mentions" ALTER COLUMN "voice_type" SET DATA TYPE "public"."enum_mentions_voice_type" USING "voice_type"::"public"."enum_mentions_voice_type";
  DROP INDEX "entries_rels_sources_id_idx";
  DROP INDEX "_entries_v_rels_sources_id_idx";
  DROP INDEX "mentions_source_idx";
  DROP INDEX "creative_seeds_rels_sources_id_idx";
  DROP INDEX "_creative_seeds_v_rels_sources_id_idx";
  DROP INDEX "payload_locked_documents_rels_sources_id_idx";
  ALTER TABLE "entries" ALTER COLUMN "body" SET DATA TYPE varchar USING "body_text";
  ALTER TABLE "_entries_v" ALTER COLUMN "version_body" SET DATA TYPE varchar USING "version_body_text";
  ALTER TABLE "entries" ADD COLUMN "observed_at" timestamp(3) with time zone;
  ALTER TABLE "entries_rels" ADD COLUMN "works_id" integer;
  ALTER TABLE "_entries_v" ADD COLUMN "version_observed_at" timestamp(3) with time zone;
  ALTER TABLE "_entries_v_rels" ADD COLUMN "works_id" integer;
  ALTER TABLE "life_events" ADD COLUMN "era" varchar;
  ALTER TABLE "mentions" ADD COLUMN "work_id" integer;
  ALTER TABLE "mentions" ADD COLUMN "observed_at" timestamp(3) with time zone;
  ALTER TABLE "mentions" ADD COLUMN "always_on_candidate" boolean DEFAULT false;
  ALTER TABLE "creative_seeds_rels" ADD COLUMN "works_id" integer;
  ALTER TABLE "creative_seeds_rels" ADD COLUMN "mentions_id" integer;
  ALTER TABLE "_creative_seeds_v_rels" ADD COLUMN "works_id" integer;
  ALTER TABLE "_creative_seeds_v_rels" ADD COLUMN "mentions_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "works_id" integer;
  ALTER TABLE "works_aliases" ADD CONSTRAINT "works_aliases_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "works_rels" ADD CONSTRAINT "works_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "works_rels" ADD CONSTRAINT "works_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "works_rels" ADD CONSTRAINT "works_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "claims_aliases" ADD CONSTRAINT "claims_aliases_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."claims"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "works_aliases_order_idx" ON "works_aliases" USING btree ("_order");
  CREATE INDEX "works_aliases_parent_id_idx" ON "works_aliases" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "works_aliases_parent_uuid_idx" ON "works_aliases" USING btree ("_parent_id","_uuid");
  CREATE INDEX "works_updated_at_idx" ON "works" USING btree ("updated_at");
  CREATE INDEX "works_created_at_idx" ON "works" USING btree ("created_at");
  CREATE INDEX "works_rels_order_idx" ON "works_rels" USING btree ("order");
  CREATE INDEX "works_rels_parent_idx" ON "works_rels" USING btree ("parent_id");
  CREATE INDEX "works_rels_path_idx" ON "works_rels" USING btree ("path");
  CREATE INDEX "works_rels_users_id_idx" ON "works_rels" USING btree ("users_id");
  CREATE INDEX "works_rels_agents_id_idx" ON "works_rels" USING btree ("agents_id");
  CREATE INDEX "claims_aliases_order_idx" ON "claims_aliases" USING btree ("_order");
  CREATE INDEX "claims_aliases_parent_id_idx" ON "claims_aliases" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "claims_aliases_parent_uuid_idx" ON "claims_aliases" USING btree ("_parent_id","_uuid");
  ALTER TABLE "entries_rels" ADD CONSTRAINT "entries_rels_works_fk" FOREIGN KEY ("works_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_entries_v_rels" ADD CONSTRAINT "_entries_v_rels_works_fk" FOREIGN KEY ("works_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "mentions" ADD CONSTRAINT "mentions_work_id_works_id_fk" FOREIGN KEY ("work_id") REFERENCES "public"."works"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "creative_seeds_rels" ADD CONSTRAINT "creative_seeds_rels_works_fk" FOREIGN KEY ("works_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "creative_seeds_rels" ADD CONSTRAINT "creative_seeds_rels_mentions_fk" FOREIGN KEY ("mentions_id") REFERENCES "public"."mentions"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_creative_seeds_v_rels" ADD CONSTRAINT "_creative_seeds_v_rels_works_fk" FOREIGN KEY ("works_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_creative_seeds_v_rels" ADD CONSTRAINT "_creative_seeds_v_rels_mentions_fk" FOREIGN KEY ("mentions_id") REFERENCES "public"."mentions"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_works_fk" FOREIGN KEY ("works_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "entries_rels_works_id_idx" ON "entries_rels" USING btree ("works_id");
  CREATE INDEX "_entries_v_rels_works_id_idx" ON "_entries_v_rels" USING btree ("works_id");
  CREATE INDEX "mentions_work_idx" ON "mentions" USING btree ("work_id");
  CREATE INDEX "creative_seeds_rels_works_id_idx" ON "creative_seeds_rels" USING btree ("works_id");
  CREATE INDEX "creative_seeds_rels_mentions_id_idx" ON "creative_seeds_rels" USING btree ("mentions_id");
  CREATE INDEX "_creative_seeds_v_rels_works_id_idx" ON "_creative_seeds_v_rels" USING btree ("works_id");
  CREATE INDEX "_creative_seeds_v_rels_mentions_id_idx" ON "_creative_seeds_v_rels" USING btree ("mentions_id");
  CREATE INDEX "payload_locked_documents_rels_works_id_idx" ON "payload_locked_documents_rels" USING btree ("works_id");
  ALTER TABLE "entries" DROP COLUMN "body_text";
  ALTER TABLE "entries" DROP COLUMN "written_at";
  ALTER TABLE "entries_rels" DROP COLUMN "sources_id";
  ALTER TABLE "_entries_v" DROP COLUMN "version_body_text";
  ALTER TABLE "_entries_v" DROP COLUMN "version_written_at";
  ALTER TABLE "_entries_v_rels" DROP COLUMN "sources_id";
  ALTER TABLE "mentions" DROP COLUMN "source_id";
  ALTER TABLE "creative_seeds_rels" DROP COLUMN "sources_id";
  ALTER TABLE "_creative_seeds_v_rels" DROP COLUMN "sources_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "sources_id";
  DROP TYPE "public"."enum_sources_type";
  DROP TYPE "public"."enum_sources_language";
  DROP TYPE "public"."enum_sources_status";`)
}
