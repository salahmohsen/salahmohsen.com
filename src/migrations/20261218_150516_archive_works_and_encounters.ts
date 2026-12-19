import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_sources_provenance_provider" AS ENUM('manual', 'trakt', 'tmdb', 'google-books', 'goodreads', 'isbn');
  CREATE TYPE "public"."enum_encounters_activity" AS ENUM('watched', 'read', 'listened', 'rated', 'other');
  CREATE TYPE "public"."enum_encounters_date_precision" AS ENUM('exact', 'month', 'year', 'circa', 'unknown');
  CREATE TYPE "public"."enum_encounters_rating_scope" AS ENUM('work', 'season', 'episode');
  CREATE TYPE "public"."enum_encounters_origin" AS ENUM('manual', 'trakt', 'goodreads', 'google-books', 'other');
  CREATE TYPE "public"."enum__encounters_v_version_activity" AS ENUM('watched', 'read', 'listened', 'rated', 'other');
  CREATE TYPE "public"."enum__encounters_v_version_date_precision" AS ENUM('exact', 'month', 'year', 'circa', 'unknown');
  CREATE TYPE "public"."enum__encounters_v_version_rating_scope" AS ENUM('work', 'season', 'episode');
  CREATE TYPE "public"."enum__encounters_v_version_origin" AS ENUM('manual', 'trakt', 'goodreads', 'google-books', 'other');
  CREATE TYPE "public"."enum_inquiries_status" AS ENUM('open', 'paused', 'closed');
  CREATE TYPE "public"."enum__inquiries_v_version_status" AS ENUM('open', 'paused', 'closed');
  CREATE TYPE "public"."enum_projects_status" AS ENUM('planned', 'active', 'paused', 'completed', 'archived');
  CREATE TYPE "public"."enum__projects_v_version_status" AS ENUM('planned', 'active', 'paused', 'completed', 'archived');
  ALTER TYPE "public"."enum_creative_seeds_status" ADD VALUE 'dismissed';
  ALTER TYPE "public"."enum__creative_seeds_v_version_status" ADD VALUE 'dismissed';
  CREATE TABLE "sources_provenance" (
    "_order" integer NOT NULL,
    "_parent_id" integer NOT NULL,
    "id" serial PRIMARY KEY NOT NULL,
    "provider" "enum_sources_provenance_provider" NOT NULL,
    "url" varchar,
    "retrieved_at" timestamp(3) with time zone,
    "_uuid" varchar
  );

  CREATE TABLE "sources_translations" (
    "_order" integer NOT NULL,
    "_parent_id" integer NOT NULL,
    "id" serial PRIMARY KEY NOT NULL,
    "language" varchar NOT NULL,
    "title" varchar NOT NULL,
    "_uuid" varchar
  );

  CREATE TABLE "encounters" (
    "id" serial PRIMARY KEY NOT NULL,
    "source_id" integer NOT NULL,
    "activity" "enum_encounters_activity" NOT NULL,
    "occurred_at" timestamp(3) with time zone,
    "date_precision" "enum_encounters_date_precision" DEFAULT 'unknown' NOT NULL,
    "season_number" numeric,
    "episode_number" numeric,
    "episode_title" varchar,
    "rating" numeric,
    "rating_scope" "enum_encounters_rating_scope",
    "origin" "enum_encounters_origin" DEFAULT 'manual' NOT NULL,
    "external_event_key" varchar,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "encounters_rels" (
    "id" serial PRIMARY KEY NOT NULL,
    "order" integer,
    "parent_id" integer NOT NULL,
    "path" varchar NOT NULL,
    "users_id" integer,
    "agents_id" integer
  );

  CREATE TABLE "_encounters_v" (
    "id" serial PRIMARY KEY NOT NULL,
    "parent_id" integer,
    "version_source_id" integer NOT NULL,
    "version_activity" "enum__encounters_v_version_activity" NOT NULL,
    "version_occurred_at" timestamp(3) with time zone,
    "version_date_precision" "enum__encounters_v_version_date_precision" DEFAULT 'unknown' NOT NULL,
    "version_season_number" numeric,
    "version_episode_number" numeric,
    "version_episode_title" varchar,
    "version_rating" numeric,
    "version_rating_scope" "enum__encounters_v_version_rating_scope",
    "version_origin" "enum__encounters_v_version_origin" DEFAULT 'manual' NOT NULL,
    "version_external_event_key" varchar,
    "version_updated_at" timestamp(3) with time zone,
    "version_created_at" timestamp(3) with time zone,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "_encounters_v_rels" (
    "id" serial PRIMARY KEY NOT NULL,
    "order" integer,
    "parent_id" integer NOT NULL,
    "path" varchar NOT NULL,
    "users_id" integer,
    "agents_id" integer
  );

  CREATE TABLE "inquiries" (
    "id" serial PRIMARY KEY NOT NULL,
    "question" varchar NOT NULL,
    "context" varchar,
    "status" "enum_inquiries_status" DEFAULT 'open' NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "deleted_at" timestamp(3) with time zone
  );

  CREATE TABLE "inquiries_rels" (
    "id" serial PRIMARY KEY NOT NULL,
    "order" integer,
    "parent_id" integer NOT NULL,
    "path" varchar NOT NULL,
    "entries_id" integer,
    "sources_id" integer,
    "encounters_id" integer,
    "claims_id" integer,
    "connections_id" integer,
    "mentions_id" integer,
    "creative_seeds_id" integer,
    "users_id" integer,
    "agents_id" integer
  );

  CREATE TABLE "_inquiries_v" (
    "id" serial PRIMARY KEY NOT NULL,
    "parent_id" integer,
    "version_question" varchar NOT NULL,
    "version_context" varchar,
    "version_status" "enum__inquiries_v_version_status" DEFAULT 'open' NOT NULL,
    "version_updated_at" timestamp(3) with time zone,
    "version_created_at" timestamp(3) with time zone,
    "version_deleted_at" timestamp(3) with time zone,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "_inquiries_v_rels" (
    "id" serial PRIMARY KEY NOT NULL,
    "order" integer,
    "parent_id" integer NOT NULL,
    "path" varchar NOT NULL,
    "entries_id" integer,
    "sources_id" integer,
    "encounters_id" integer,
    "claims_id" integer,
    "connections_id" integer,
    "mentions_id" integer,
    "creative_seeds_id" integer,
    "users_id" integer,
    "agents_id" integer
  );

  CREATE TABLE "projects" (
    "id" serial PRIMARY KEY NOT NULL,
    "title" varchar NOT NULL,
    "form" varchar,
    "intent" varchar,
    "status" "enum_projects_status" DEFAULT 'planned' NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "deleted_at" timestamp(3) with time zone
  );

  CREATE TABLE "projects_rels" (
    "id" serial PRIMARY KEY NOT NULL,
    "order" integer,
    "parent_id" integer NOT NULL,
    "path" varchar NOT NULL,
    "inquiries_id" integer,
    "entries_id" integer,
    "sources_id" integer,
    "creative_seeds_id" integer,
    "users_id" integer,
    "agents_id" integer
  );

  CREATE TABLE "_projects_v" (
    "id" serial PRIMARY KEY NOT NULL,
    "parent_id" integer,
    "version_title" varchar NOT NULL,
    "version_form" varchar,
    "version_intent" varchar,
    "version_status" "enum__projects_v_version_status" DEFAULT 'planned' NOT NULL,
    "version_updated_at" timestamp(3) with time zone,
    "version_created_at" timestamp(3) with time zone,
    "version_deleted_at" timestamp(3) with time zone,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "_projects_v_rels" (
    "id" serial PRIMARY KEY NOT NULL,
    "order" integer,
    "parent_id" integer NOT NULL,
    "path" varchar NOT NULL,
    "inquiries_id" integer,
    "entries_id" integer,
    "sources_id" integer,
    "creative_seeds_id" integer,
    "users_id" integer,
    "agents_id" integer
  );

  ALTER TABLE "entries" ADD COLUMN "processing_extraction_version" varchar;
  ALTER TABLE "entries" ADD COLUMN "processing_last_extracted_at" timestamp(3) with time zone;
  ALTER TABLE "entries_rels" ADD COLUMN "encounters_id" integer;
  ALTER TABLE "_entries_v" ADD COLUMN "version_processing_extraction_version" varchar;
  ALTER TABLE "_entries_v" ADD COLUMN "version_processing_last_extracted_at" timestamp(3) with time zone;
  ALTER TABLE "_entries_v_rels" ADD COLUMN "encounters_id" integer;
  ALTER TABLE "sources" ADD COLUMN "identifiers_trakt_movie_id" varchar;
  ALTER TABLE "sources" ADD COLUMN "identifiers_trakt_show_id" varchar;
  ALTER TABLE "sources" ADD COLUMN "identifiers_tmdb_movie_id" varchar;
  ALTER TABLE "sources" ADD COLUMN "identifiers_tmdb_show_id" varchar;
  ALTER TABLE "sources" ADD COLUMN "identifiers_google_books_id" varchar;
  ALTER TABLE "sources" ADD COLUMN "identifiers_isbn10" varchar;
  ALTER TABLE "sources" ADD COLUMN "identifiers_isbn13" varchar;
  ALTER TABLE "sources" ADD COLUMN "identifiers_goodreads_book_id" varchar;
  ALTER TABLE "sources" ADD COLUMN "identifiers_goodreads_work_id" varchar;
  ALTER TABLE "sources" ADD COLUMN "original_title" varchar;
  ALTER TABLE "sources" ADD COLUMN "original_language" varchar;
  ALTER TABLE "sources" ADD COLUMN "edition_label" varchar;
  ALTER TABLE "sources" ADD COLUMN "edition_publisher" varchar;
  ALTER TABLE "sources" ADD COLUMN "edition_year" numeric;
  ALTER TABLE "sources" ADD COLUMN "edition_language" varchar;
  ALTER TABLE "sources" ADD COLUMN "edition_translator" varchar;
  ALTER TABLE "claims" ADD COLUMN "engine_version" varchar;
  ALTER TABLE "claims" ADD COLUMN "engine_model" varchar;
  ALTER TABLE "claims" ADD COLUMN "engine_input_fingerprint" varchar;
  ALTER TABLE "claims" ADD COLUMN "engine_generated_at" timestamp(3) with time zone;
  ALTER TABLE "claims" ADD COLUMN "engine_idempotency_key" varchar;
  ALTER TABLE "mentions" ADD COLUMN "engine_version" varchar;
  ALTER TABLE "mentions" ADD COLUMN "engine_model" varchar;
  ALTER TABLE "mentions" ADD COLUMN "engine_input_fingerprint" varchar;
  ALTER TABLE "mentions" ADD COLUMN "engine_generated_at" timestamp(3) with time zone;
  ALTER TABLE "mentions" ADD COLUMN "engine_idempotency_key" varchar;
  ALTER TABLE "connections" ADD COLUMN "qualification" varchar;
  ALTER TABLE "connections" ADD COLUMN "engine_version" varchar;
  ALTER TABLE "connections" ADD COLUMN "engine_model" varchar;
  ALTER TABLE "connections" ADD COLUMN "engine_input_fingerprint" varchar;
  ALTER TABLE "connections" ADD COLUMN "engine_generated_at" timestamp(3) with time zone;
  ALTER TABLE "connections" ADD COLUMN "engine_idempotency_key" varchar;
  ALTER TABLE "creative_seeds" ADD COLUMN "premise" varchar;
  ALTER TABLE "creative_seeds" ADD COLUMN "engine_version" varchar;
  ALTER TABLE "creative_seeds" ADD COLUMN "engine_model" varchar;
  ALTER TABLE "creative_seeds" ADD COLUMN "engine_input_fingerprint" varchar;
  ALTER TABLE "creative_seeds" ADD COLUMN "engine_generated_at" timestamp(3) with time zone;
  ALTER TABLE "creative_seeds" ADD COLUMN "engine_idempotency_key" varchar;
  ALTER TABLE "creative_seeds_rels" ADD COLUMN "mentions_id" integer;
  ALTER TABLE "_creative_seeds_v" ADD COLUMN "version_premise" varchar;
  ALTER TABLE "_creative_seeds_v" ADD COLUMN "version_engine_version" varchar;
  ALTER TABLE "_creative_seeds_v" ADD COLUMN "version_engine_model" varchar;
  ALTER TABLE "_creative_seeds_v" ADD COLUMN "version_engine_input_fingerprint" varchar;
  ALTER TABLE "_creative_seeds_v" ADD COLUMN "version_engine_generated_at" timestamp(3) with time zone;
  ALTER TABLE "_creative_seeds_v" ADD COLUMN "version_engine_idempotency_key" varchar;
  ALTER TABLE "_creative_seeds_v_rels" ADD COLUMN "mentions_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "encounters_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "inquiries_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "projects_id" integer;
  ALTER TABLE "sources_provenance" ADD CONSTRAINT "sources_provenance_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "sources_translations" ADD CONSTRAINT "sources_translations_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "encounters" ADD CONSTRAINT "encounters_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "encounters_rels" ADD CONSTRAINT "encounters_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."encounters"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "encounters_rels" ADD CONSTRAINT "encounters_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "encounters_rels" ADD CONSTRAINT "encounters_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_encounters_v" ADD CONSTRAINT "_encounters_v_parent_id_encounters_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."encounters"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_encounters_v" ADD CONSTRAINT "_encounters_v_version_source_id_sources_id_fk" FOREIGN KEY ("version_source_id") REFERENCES "public"."sources"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_encounters_v_rels" ADD CONSTRAINT "_encounters_v_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_encounters_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_encounters_v_rels" ADD CONSTRAINT "_encounters_v_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_encounters_v_rels" ADD CONSTRAINT "_encounters_v_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "inquiries_rels" ADD CONSTRAINT "inquiries_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."inquiries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "inquiries_rels" ADD CONSTRAINT "inquiries_rels_entries_fk" FOREIGN KEY ("entries_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "inquiries_rels" ADD CONSTRAINT "inquiries_rels_sources_fk" FOREIGN KEY ("sources_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "inquiries_rels" ADD CONSTRAINT "inquiries_rels_encounters_fk" FOREIGN KEY ("encounters_id") REFERENCES "public"."encounters"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "inquiries_rels" ADD CONSTRAINT "inquiries_rels_claims_fk" FOREIGN KEY ("claims_id") REFERENCES "public"."claims"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "inquiries_rels" ADD CONSTRAINT "inquiries_rels_connections_fk" FOREIGN KEY ("connections_id") REFERENCES "public"."connections"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "inquiries_rels" ADD CONSTRAINT "inquiries_rels_mentions_fk" FOREIGN KEY ("mentions_id") REFERENCES "public"."mentions"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "inquiries_rels" ADD CONSTRAINT "inquiries_rels_creative_seeds_fk" FOREIGN KEY ("creative_seeds_id") REFERENCES "public"."creative_seeds"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "inquiries_rels" ADD CONSTRAINT "inquiries_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "inquiries_rels" ADD CONSTRAINT "inquiries_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_inquiries_v" ADD CONSTRAINT "_inquiries_v_parent_id_inquiries_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."inquiries"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_inquiries_v_rels" ADD CONSTRAINT "_inquiries_v_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_inquiries_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_inquiries_v_rels" ADD CONSTRAINT "_inquiries_v_rels_entries_fk" FOREIGN KEY ("entries_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_inquiries_v_rels" ADD CONSTRAINT "_inquiries_v_rels_sources_fk" FOREIGN KEY ("sources_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_inquiries_v_rels" ADD CONSTRAINT "_inquiries_v_rels_encounters_fk" FOREIGN KEY ("encounters_id") REFERENCES "public"."encounters"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_inquiries_v_rels" ADD CONSTRAINT "_inquiries_v_rels_claims_fk" FOREIGN KEY ("claims_id") REFERENCES "public"."claims"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_inquiries_v_rels" ADD CONSTRAINT "_inquiries_v_rels_connections_fk" FOREIGN KEY ("connections_id") REFERENCES "public"."connections"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_inquiries_v_rels" ADD CONSTRAINT "_inquiries_v_rels_mentions_fk" FOREIGN KEY ("mentions_id") REFERENCES "public"."mentions"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_inquiries_v_rels" ADD CONSTRAINT "_inquiries_v_rels_creative_seeds_fk" FOREIGN KEY ("creative_seeds_id") REFERENCES "public"."creative_seeds"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_inquiries_v_rels" ADD CONSTRAINT "_inquiries_v_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_inquiries_v_rels" ADD CONSTRAINT "_inquiries_v_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_rels" ADD CONSTRAINT "projects_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_rels" ADD CONSTRAINT "projects_rels_inquiries_fk" FOREIGN KEY ("inquiries_id") REFERENCES "public"."inquiries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_rels" ADD CONSTRAINT "projects_rels_entries_fk" FOREIGN KEY ("entries_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_rels" ADD CONSTRAINT "projects_rels_sources_fk" FOREIGN KEY ("sources_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_rels" ADD CONSTRAINT "projects_rels_creative_seeds_fk" FOREIGN KEY ("creative_seeds_id") REFERENCES "public"."creative_seeds"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_rels" ADD CONSTRAINT "projects_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_rels" ADD CONSTRAINT "projects_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v" ADD CONSTRAINT "_projects_v_parent_id_projects_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_projects_v_rels" ADD CONSTRAINT "_projects_v_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_projects_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_rels" ADD CONSTRAINT "_projects_v_rels_inquiries_fk" FOREIGN KEY ("inquiries_id") REFERENCES "public"."inquiries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_rels" ADD CONSTRAINT "_projects_v_rels_entries_fk" FOREIGN KEY ("entries_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_rels" ADD CONSTRAINT "_projects_v_rels_sources_fk" FOREIGN KEY ("sources_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_rels" ADD CONSTRAINT "_projects_v_rels_creative_seeds_fk" FOREIGN KEY ("creative_seeds_id") REFERENCES "public"."creative_seeds"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_rels" ADD CONSTRAINT "_projects_v_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_rels" ADD CONSTRAINT "_projects_v_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "sources_provenance_order_idx" ON "sources_provenance" USING btree ("_order");
  CREATE INDEX "sources_provenance_parent_id_idx" ON "sources_provenance" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "sources_provenance_parent_uuid_idx" ON "sources_provenance" USING btree ("_parent_id","_uuid");
  CREATE INDEX "sources_translations_order_idx" ON "sources_translations" USING btree ("_order");
  CREATE INDEX "sources_translations_parent_id_idx" ON "sources_translations" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "sources_translations_parent_uuid_idx" ON "sources_translations" USING btree ("_parent_id","_uuid");
  CREATE INDEX "encounters_source_idx" ON "encounters" USING btree ("source_id");
  CREATE INDEX "encounters_updated_at_idx" ON "encounters" USING btree ("updated_at");
  CREATE INDEX "encounters_created_at_idx" ON "encounters" USING btree ("created_at");
  CREATE UNIQUE INDEX "origin_externalEventKey_idx" ON "encounters" USING btree ("origin","external_event_key");
  CREATE INDEX "encounters_rels_order_idx" ON "encounters_rels" USING btree ("order");
  CREATE INDEX "encounters_rels_parent_idx" ON "encounters_rels" USING btree ("parent_id");
  CREATE INDEX "encounters_rels_path_idx" ON "encounters_rels" USING btree ("path");
  CREATE INDEX "encounters_rels_users_id_idx" ON "encounters_rels" USING btree ("users_id");
  CREATE INDEX "encounters_rels_agents_id_idx" ON "encounters_rels" USING btree ("agents_id");
  CREATE INDEX "_encounters_v_parent_idx" ON "_encounters_v" USING btree ("parent_id");
  CREATE INDEX "_encounters_v_version_version_source_idx" ON "_encounters_v" USING btree ("version_source_id");
  CREATE INDEX "_encounters_v_version_version_updated_at_idx" ON "_encounters_v" USING btree ("version_updated_at");
  CREATE INDEX "_encounters_v_version_version_created_at_idx" ON "_encounters_v" USING btree ("version_created_at");
  CREATE INDEX "_encounters_v_created_at_idx" ON "_encounters_v" USING btree ("created_at");
  CREATE INDEX "_encounters_v_updated_at_idx" ON "_encounters_v" USING btree ("updated_at");
  CREATE INDEX "version_origin_version_externalEventKey_idx" ON "_encounters_v" USING btree ("version_origin","version_external_event_key");
  CREATE INDEX "_encounters_v_rels_order_idx" ON "_encounters_v_rels" USING btree ("order");
  CREATE INDEX "_encounters_v_rels_parent_idx" ON "_encounters_v_rels" USING btree ("parent_id");
  CREATE INDEX "_encounters_v_rels_path_idx" ON "_encounters_v_rels" USING btree ("path");
  CREATE INDEX "_encounters_v_rels_users_id_idx" ON "_encounters_v_rels" USING btree ("users_id");
  CREATE INDEX "_encounters_v_rels_agents_id_idx" ON "_encounters_v_rels" USING btree ("agents_id");
  CREATE INDEX "inquiries_updated_at_idx" ON "inquiries" USING btree ("updated_at");
  CREATE INDEX "inquiries_created_at_idx" ON "inquiries" USING btree ("created_at");
  CREATE INDEX "inquiries_deleted_at_idx" ON "inquiries" USING btree ("deleted_at");
  CREATE INDEX "inquiries_rels_order_idx" ON "inquiries_rels" USING btree ("order");
  CREATE INDEX "inquiries_rels_parent_idx" ON "inquiries_rels" USING btree ("parent_id");
  CREATE INDEX "inquiries_rels_path_idx" ON "inquiries_rels" USING btree ("path");
  CREATE INDEX "inquiries_rels_entries_id_idx" ON "inquiries_rels" USING btree ("entries_id");
  CREATE INDEX "inquiries_rels_sources_id_idx" ON "inquiries_rels" USING btree ("sources_id");
  CREATE INDEX "inquiries_rels_encounters_id_idx" ON "inquiries_rels" USING btree ("encounters_id");
  CREATE INDEX "inquiries_rels_claims_id_idx" ON "inquiries_rels" USING btree ("claims_id");
  CREATE INDEX "inquiries_rels_connections_id_idx" ON "inquiries_rels" USING btree ("connections_id");
  CREATE INDEX "inquiries_rels_mentions_id_idx" ON "inquiries_rels" USING btree ("mentions_id");
  CREATE INDEX "inquiries_rels_creative_seeds_id_idx" ON "inquiries_rels" USING btree ("creative_seeds_id");
  CREATE INDEX "inquiries_rels_users_id_idx" ON "inquiries_rels" USING btree ("users_id");
  CREATE INDEX "inquiries_rels_agents_id_idx" ON "inquiries_rels" USING btree ("agents_id");
  CREATE INDEX "_inquiries_v_parent_idx" ON "_inquiries_v" USING btree ("parent_id");
  CREATE INDEX "_inquiries_v_version_version_updated_at_idx" ON "_inquiries_v" USING btree ("version_updated_at");
  CREATE INDEX "_inquiries_v_version_version_created_at_idx" ON "_inquiries_v" USING btree ("version_created_at");
  CREATE INDEX "_inquiries_v_version_version_deleted_at_idx" ON "_inquiries_v" USING btree ("version_deleted_at");
  CREATE INDEX "_inquiries_v_created_at_idx" ON "_inquiries_v" USING btree ("created_at");
  CREATE INDEX "_inquiries_v_updated_at_idx" ON "_inquiries_v" USING btree ("updated_at");
  CREATE INDEX "_inquiries_v_rels_order_idx" ON "_inquiries_v_rels" USING btree ("order");
  CREATE INDEX "_inquiries_v_rels_parent_idx" ON "_inquiries_v_rels" USING btree ("parent_id");
  CREATE INDEX "_inquiries_v_rels_path_idx" ON "_inquiries_v_rels" USING btree ("path");
  CREATE INDEX "_inquiries_v_rels_entries_id_idx" ON "_inquiries_v_rels" USING btree ("entries_id");
  CREATE INDEX "_inquiries_v_rels_sources_id_idx" ON "_inquiries_v_rels" USING btree ("sources_id");
  CREATE INDEX "_inquiries_v_rels_encounters_id_idx" ON "_inquiries_v_rels" USING btree ("encounters_id");
  CREATE INDEX "_inquiries_v_rels_claims_id_idx" ON "_inquiries_v_rels" USING btree ("claims_id");
  CREATE INDEX "_inquiries_v_rels_connections_id_idx" ON "_inquiries_v_rels" USING btree ("connections_id");
  CREATE INDEX "_inquiries_v_rels_mentions_id_idx" ON "_inquiries_v_rels" USING btree ("mentions_id");
  CREATE INDEX "_inquiries_v_rels_creative_seeds_id_idx" ON "_inquiries_v_rels" USING btree ("creative_seeds_id");
  CREATE INDEX "_inquiries_v_rels_users_id_idx" ON "_inquiries_v_rels" USING btree ("users_id");
  CREATE INDEX "_inquiries_v_rels_agents_id_idx" ON "_inquiries_v_rels" USING btree ("agents_id");
  CREATE INDEX "projects_updated_at_idx" ON "projects" USING btree ("updated_at");
  CREATE INDEX "projects_created_at_idx" ON "projects" USING btree ("created_at");
  CREATE INDEX "projects_deleted_at_idx" ON "projects" USING btree ("deleted_at");
  CREATE INDEX "projects_rels_order_idx" ON "projects_rels" USING btree ("order");
  CREATE INDEX "projects_rels_parent_idx" ON "projects_rels" USING btree ("parent_id");
  CREATE INDEX "projects_rels_path_idx" ON "projects_rels" USING btree ("path");
  CREATE INDEX "projects_rels_inquiries_id_idx" ON "projects_rels" USING btree ("inquiries_id");
  CREATE INDEX "projects_rels_entries_id_idx" ON "projects_rels" USING btree ("entries_id");
  CREATE INDEX "projects_rels_sources_id_idx" ON "projects_rels" USING btree ("sources_id");
  CREATE INDEX "projects_rels_creative_seeds_id_idx" ON "projects_rels" USING btree ("creative_seeds_id");
  CREATE INDEX "projects_rels_users_id_idx" ON "projects_rels" USING btree ("users_id");
  CREATE INDEX "projects_rels_agents_id_idx" ON "projects_rels" USING btree ("agents_id");
  CREATE INDEX "_projects_v_parent_idx" ON "_projects_v" USING btree ("parent_id");
  CREATE INDEX "_projects_v_version_version_updated_at_idx" ON "_projects_v" USING btree ("version_updated_at");
  CREATE INDEX "_projects_v_version_version_created_at_idx" ON "_projects_v" USING btree ("version_created_at");
  CREATE INDEX "_projects_v_version_version_deleted_at_idx" ON "_projects_v" USING btree ("version_deleted_at");
  CREATE INDEX "_projects_v_created_at_idx" ON "_projects_v" USING btree ("created_at");
  CREATE INDEX "_projects_v_updated_at_idx" ON "_projects_v" USING btree ("updated_at");
  CREATE INDEX "_projects_v_rels_order_idx" ON "_projects_v_rels" USING btree ("order");
  CREATE INDEX "_projects_v_rels_parent_idx" ON "_projects_v_rels" USING btree ("parent_id");
  CREATE INDEX "_projects_v_rels_path_idx" ON "_projects_v_rels" USING btree ("path");
  CREATE INDEX "_projects_v_rels_inquiries_id_idx" ON "_projects_v_rels" USING btree ("inquiries_id");
  CREATE INDEX "_projects_v_rels_entries_id_idx" ON "_projects_v_rels" USING btree ("entries_id");
  CREATE INDEX "_projects_v_rels_sources_id_idx" ON "_projects_v_rels" USING btree ("sources_id");
  CREATE INDEX "_projects_v_rels_creative_seeds_id_idx" ON "_projects_v_rels" USING btree ("creative_seeds_id");
  CREATE INDEX "_projects_v_rels_users_id_idx" ON "_projects_v_rels" USING btree ("users_id");
  CREATE INDEX "_projects_v_rels_agents_id_idx" ON "_projects_v_rels" USING btree ("agents_id");
  ALTER TABLE "entries_rels" ADD CONSTRAINT "entries_rels_encounters_fk" FOREIGN KEY ("encounters_id") REFERENCES "public"."encounters"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_entries_v_rels" ADD CONSTRAINT "_entries_v_rels_encounters_fk" FOREIGN KEY ("encounters_id") REFERENCES "public"."encounters"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "creative_seeds_rels" ADD CONSTRAINT "creative_seeds_rels_mentions_fk" FOREIGN KEY ("mentions_id") REFERENCES "public"."mentions"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_creative_seeds_v_rels" ADD CONSTRAINT "_creative_seeds_v_rels_mentions_fk" FOREIGN KEY ("mentions_id") REFERENCES "public"."mentions"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_encounters_fk" FOREIGN KEY ("encounters_id") REFERENCES "public"."encounters"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_inquiries_fk" FOREIGN KEY ("inquiries_id") REFERENCES "public"."inquiries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_projects_fk" FOREIGN KEY ("projects_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "entries_rels_encounters_id_idx" ON "entries_rels" USING btree ("encounters_id");
  CREATE INDEX "_entries_v_rels_encounters_id_idx" ON "_entries_v_rels" USING btree ("encounters_id");
  CREATE UNIQUE INDEX "sources_identifiers_identifiers_trakt_movie_id_idx" ON "sources" USING btree ("identifiers_trakt_movie_id");
  CREATE UNIQUE INDEX "sources_identifiers_identifiers_trakt_show_id_idx" ON "sources" USING btree ("identifiers_trakt_show_id");
  CREATE UNIQUE INDEX "sources_identifiers_identifiers_tmdb_movie_id_idx" ON "sources" USING btree ("identifiers_tmdb_movie_id");
  CREATE UNIQUE INDEX "sources_identifiers_identifiers_tmdb_show_id_idx" ON "sources" USING btree ("identifiers_tmdb_show_id");
  CREATE UNIQUE INDEX "sources_identifiers_identifiers_google_books_id_idx" ON "sources" USING btree ("identifiers_google_books_id");
  CREATE UNIQUE INDEX "sources_identifiers_identifiers_isbn10_idx" ON "sources" USING btree ("identifiers_isbn10");
  CREATE UNIQUE INDEX "sources_identifiers_identifiers_isbn13_idx" ON "sources" USING btree ("identifiers_isbn13");
  CREATE UNIQUE INDEX "sources_identifiers_identifiers_goodreads_book_id_idx" ON "sources" USING btree ("identifiers_goodreads_book_id");
  CREATE UNIQUE INDEX "sources_identifiers_identifiers_goodreads_work_id_idx" ON "sources" USING btree ("identifiers_goodreads_work_id");
  CREATE UNIQUE INDEX "claims_engine_engine_idempotency_key_idx" ON "claims" USING btree ("engine_idempotency_key");
  CREATE UNIQUE INDEX "mentions_engine_engine_idempotency_key_idx" ON "mentions" USING btree ("engine_idempotency_key");
  CREATE UNIQUE INDEX "connections_engine_engine_idempotency_key_idx" ON "connections" USING btree ("engine_idempotency_key");
  CREATE UNIQUE INDEX "creative_seeds_engine_engine_idempotency_key_idx" ON "creative_seeds" USING btree ("engine_idempotency_key");
  CREATE INDEX "creative_seeds_rels_mentions_id_idx" ON "creative_seeds_rels" USING btree ("mentions_id");
  CREATE INDEX "_creative_seeds_v_version_engine_version_engine_idempote_idx" ON "_creative_seeds_v" USING btree ("version_engine_idempotency_key");
  CREATE INDEX "_creative_seeds_v_rels_mentions_id_idx" ON "_creative_seeds_v_rels" USING btree ("mentions_id");
  CREATE INDEX "payload_locked_documents_rels_encounters_id_idx" ON "payload_locked_documents_rels" USING btree ("encounters_id");
  CREATE INDEX "payload_locked_documents_rels_inquiries_id_idx" ON "payload_locked_documents_rels" USING btree ("inquiries_id");
  CREATE INDEX "payload_locked_documents_rels_projects_id_idx" ON "payload_locked_documents_rels" USING btree ("projects_id");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  DO $$
  BEGIN
    LOCK TABLE sources_provenance, sources_translations, encounters, encounters_rels, _encounters_v, _encounters_v_rels, inquiries, inquiries_rels, _inquiries_v, _inquiries_v_rels, projects, projects_rels, _projects_v, _projects_v_rels, entries, entries_rels, _entries_v, _entries_v_rels, sources, claims, mentions, connections, creative_seeds, creative_seeds_rels, _creative_seeds_v, _creative_seeds_v_rels, payload_locked_documents_rels IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT FROM "sources_provenance")
      OR EXISTS (SELECT FROM "sources_translations")
      OR EXISTS (SELECT FROM "encounters")
      OR EXISTS (SELECT FROM "_encounters_v")
      OR EXISTS (SELECT FROM "inquiries")
      OR EXISTS (SELECT FROM "_inquiries_v")
      OR EXISTS (SELECT FROM "projects")
      OR EXISTS (SELECT FROM "_projects_v")
      OR EXISTS (SELECT FROM "entries" WHERE num_nonnulls(processing_extraction_version, processing_last_extracted_at) > 0)
      OR EXISTS (SELECT FROM "entries_rels" WHERE num_nonnulls(encounters_id) > 0)
      OR EXISTS (SELECT FROM "_entries_v" WHERE num_nonnulls(version_processing_extraction_version, version_processing_last_extracted_at) > 0)
      OR EXISTS (SELECT FROM "_entries_v_rels" WHERE num_nonnulls(encounters_id) > 0)
      OR EXISTS (SELECT FROM "sources" WHERE num_nonnulls(identifiers_trakt_movie_id, identifiers_trakt_show_id, identifiers_tmdb_movie_id, identifiers_tmdb_show_id, identifiers_google_books_id, identifiers_isbn10, identifiers_isbn13, identifiers_goodreads_book_id, identifiers_goodreads_work_id, original_title, original_language, edition_label, edition_publisher, edition_year, edition_language, edition_translator) > 0)
      OR EXISTS (SELECT FROM "claims" WHERE num_nonnulls(engine_version, engine_model, engine_input_fingerprint, engine_generated_at, engine_idempotency_key) > 0)
      OR EXISTS (SELECT FROM "mentions" WHERE num_nonnulls(engine_version, engine_model, engine_input_fingerprint, engine_generated_at, engine_idempotency_key) > 0)
      OR EXISTS (SELECT FROM "connections" WHERE num_nonnulls(qualification, engine_version, engine_model, engine_input_fingerprint, engine_generated_at, engine_idempotency_key) > 0)
      OR EXISTS (SELECT FROM "creative_seeds" WHERE status = 'dismissed' OR num_nonnulls(premise, engine_version, engine_model, engine_input_fingerprint, engine_generated_at, engine_idempotency_key) > 0)
      OR EXISTS (SELECT FROM "creative_seeds_rels" WHERE num_nonnulls(mentions_id) > 0)
      OR EXISTS (SELECT FROM "_creative_seeds_v" WHERE version_status = 'dismissed' OR num_nonnulls(version_premise, version_engine_version, version_engine_model, version_engine_input_fingerprint, version_engine_generated_at, version_engine_idempotency_key) > 0)
      OR EXISTS (SELECT FROM "_creative_seeds_v_rels" WHERE num_nonnulls(mentions_id) > 0)
      OR EXISTS (SELECT FROM "payload_locked_documents_rels" WHERE num_nonnulls(encounters_id, inquiries_id, projects_id) > 0) THEN
      RAISE EXCEPTION 'cannot roll back archive_works_and_encounters while new data or versions exist';
    END IF;
  END $$;
  ALTER TABLE "entries_rels" DROP CONSTRAINT "entries_rels_encounters_fk";
  ALTER TABLE "_entries_v_rels" DROP CONSTRAINT "_entries_v_rels_encounters_fk";
  ALTER TABLE "creative_seeds_rels" DROP CONSTRAINT "creative_seeds_rels_mentions_fk";
  ALTER TABLE "_creative_seeds_v_rels" DROP CONSTRAINT "_creative_seeds_v_rels_mentions_fk";
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_encounters_fk";
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_inquiries_fk";
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_projects_fk";
  DROP TABLE "sources_provenance", "sources_translations", "encounters", "encounters_rels", "_encounters_v", "_encounters_v_rels", "inquiries", "inquiries_rels", "_inquiries_v", "_inquiries_v_rels", "projects", "projects_rels", "_projects_v", "_projects_v_rels";

  ALTER TABLE "creative_seeds" ALTER COLUMN "status" SET DATA TYPE text;
  ALTER TABLE "creative_seeds" ALTER COLUMN "status" SET DEFAULT 'incubating'::text;
  DROP TYPE "public"."enum_creative_seeds_status";
  CREATE TYPE "public"."enum_creative_seeds_status" AS ENUM('incubating', 'ready', 'in-progress', 'published', 'compost');
  ALTER TABLE "creative_seeds" ALTER COLUMN "status" SET DEFAULT 'incubating'::"public"."enum_creative_seeds_status";
  ALTER TABLE "creative_seeds" ALTER COLUMN "status" SET DATA TYPE "public"."enum_creative_seeds_status" USING "status"::"public"."enum_creative_seeds_status";
  ALTER TABLE "_creative_seeds_v" ALTER COLUMN "version_status" SET DATA TYPE text;
  ALTER TABLE "_creative_seeds_v" ALTER COLUMN "version_status" SET DEFAULT 'incubating'::text;
  DROP TYPE "public"."enum__creative_seeds_v_version_status";
  CREATE TYPE "public"."enum__creative_seeds_v_version_status" AS ENUM('incubating', 'ready', 'in-progress', 'published', 'compost');
  ALTER TABLE "_creative_seeds_v" ALTER COLUMN "version_status" SET DEFAULT 'incubating'::"public"."enum__creative_seeds_v_version_status";
  ALTER TABLE "_creative_seeds_v" ALTER COLUMN "version_status" SET DATA TYPE "public"."enum__creative_seeds_v_version_status" USING "version_status"::"public"."enum__creative_seeds_v_version_status";
  DROP INDEX "entries_rels_encounters_id_idx";
  DROP INDEX "_entries_v_rels_encounters_id_idx";
  DROP INDEX "sources_identifiers_identifiers_trakt_movie_id_idx";
  DROP INDEX "sources_identifiers_identifiers_trakt_show_id_idx";
  DROP INDEX "sources_identifiers_identifiers_tmdb_movie_id_idx";
  DROP INDEX "sources_identifiers_identifiers_tmdb_show_id_idx";
  DROP INDEX "sources_identifiers_identifiers_google_books_id_idx";
  DROP INDEX "sources_identifiers_identifiers_isbn10_idx";
  DROP INDEX "sources_identifiers_identifiers_isbn13_idx";
  DROP INDEX "sources_identifiers_identifiers_goodreads_book_id_idx";
  DROP INDEX "sources_identifiers_identifiers_goodreads_work_id_idx";
  DROP INDEX "claims_engine_engine_idempotency_key_idx";
  DROP INDEX "mentions_engine_engine_idempotency_key_idx";
  DROP INDEX "connections_engine_engine_idempotency_key_idx";
  DROP INDEX "creative_seeds_engine_engine_idempotency_key_idx";
  DROP INDEX "creative_seeds_rels_mentions_id_idx";
  DROP INDEX "_creative_seeds_v_version_engine_version_engine_idempote_idx";
  DROP INDEX "_creative_seeds_v_rels_mentions_id_idx";
  DROP INDEX "payload_locked_documents_rels_encounters_id_idx";
  DROP INDEX "payload_locked_documents_rels_inquiries_id_idx";
  DROP INDEX "payload_locked_documents_rels_projects_id_idx";
  ALTER TABLE "entries" DROP COLUMN "processing_extraction_version";
  ALTER TABLE "entries" DROP COLUMN "processing_last_extracted_at";
  ALTER TABLE "entries_rels" DROP COLUMN "encounters_id";
  ALTER TABLE "_entries_v" DROP COLUMN "version_processing_extraction_version";
  ALTER TABLE "_entries_v" DROP COLUMN "version_processing_last_extracted_at";
  ALTER TABLE "_entries_v_rels" DROP COLUMN "encounters_id";
  ALTER TABLE "sources" DROP COLUMN "identifiers_trakt_movie_id";
  ALTER TABLE "sources" DROP COLUMN "identifiers_trakt_show_id";
  ALTER TABLE "sources" DROP COLUMN "identifiers_tmdb_movie_id";
  ALTER TABLE "sources" DROP COLUMN "identifiers_tmdb_show_id";
  ALTER TABLE "sources" DROP COLUMN "identifiers_google_books_id";
  ALTER TABLE "sources" DROP COLUMN "identifiers_isbn10";
  ALTER TABLE "sources" DROP COLUMN "identifiers_isbn13";
  ALTER TABLE "sources" DROP COLUMN "identifiers_goodreads_book_id";
  ALTER TABLE "sources" DROP COLUMN "identifiers_goodreads_work_id";
  ALTER TABLE "sources" DROP COLUMN "original_title";
  ALTER TABLE "sources" DROP COLUMN "original_language";
  ALTER TABLE "sources" DROP COLUMN "edition_label";
  ALTER TABLE "sources" DROP COLUMN "edition_publisher";
  ALTER TABLE "sources" DROP COLUMN "edition_year";
  ALTER TABLE "sources" DROP COLUMN "edition_language";
  ALTER TABLE "sources" DROP COLUMN "edition_translator";
  ALTER TABLE "claims" DROP COLUMN "engine_version";
  ALTER TABLE "claims" DROP COLUMN "engine_model";
  ALTER TABLE "claims" DROP COLUMN "engine_input_fingerprint";
  ALTER TABLE "claims" DROP COLUMN "engine_generated_at";
  ALTER TABLE "claims" DROP COLUMN "engine_idempotency_key";
  ALTER TABLE "mentions" DROP COLUMN "engine_version";
  ALTER TABLE "mentions" DROP COLUMN "engine_model";
  ALTER TABLE "mentions" DROP COLUMN "engine_input_fingerprint";
  ALTER TABLE "mentions" DROP COLUMN "engine_generated_at";
  ALTER TABLE "mentions" DROP COLUMN "engine_idempotency_key";
  ALTER TABLE "connections" DROP COLUMN "qualification";
  ALTER TABLE "connections" DROP COLUMN "engine_version";
  ALTER TABLE "connections" DROP COLUMN "engine_model";
  ALTER TABLE "connections" DROP COLUMN "engine_input_fingerprint";
  ALTER TABLE "connections" DROP COLUMN "engine_generated_at";
  ALTER TABLE "connections" DROP COLUMN "engine_idempotency_key";
  ALTER TABLE "creative_seeds" DROP COLUMN "premise";
  ALTER TABLE "creative_seeds" DROP COLUMN "engine_version";
  ALTER TABLE "creative_seeds" DROP COLUMN "engine_model";
  ALTER TABLE "creative_seeds" DROP COLUMN "engine_input_fingerprint";
  ALTER TABLE "creative_seeds" DROP COLUMN "engine_generated_at";
  ALTER TABLE "creative_seeds" DROP COLUMN "engine_idempotency_key";
  ALTER TABLE "creative_seeds_rels" DROP COLUMN "mentions_id";
  ALTER TABLE "_creative_seeds_v" DROP COLUMN "version_premise";
  ALTER TABLE "_creative_seeds_v" DROP COLUMN "version_engine_version";
  ALTER TABLE "_creative_seeds_v" DROP COLUMN "version_engine_model";
  ALTER TABLE "_creative_seeds_v" DROP COLUMN "version_engine_input_fingerprint";
  ALTER TABLE "_creative_seeds_v" DROP COLUMN "version_engine_generated_at";
  ALTER TABLE "_creative_seeds_v" DROP COLUMN "version_engine_idempotency_key";
  ALTER TABLE "_creative_seeds_v_rels" DROP COLUMN "mentions_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "encounters_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "inquiries_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "projects_id";
  DROP TYPE "public"."enum_sources_provenance_provider";
  DROP TYPE "public"."enum_encounters_activity";
  DROP TYPE "public"."enum_encounters_date_precision";
  DROP TYPE "public"."enum_encounters_rating_scope";
  DROP TYPE "public"."enum_encounters_origin";
  DROP TYPE "public"."enum__encounters_v_version_activity";
  DROP TYPE "public"."enum__encounters_v_version_date_precision";
  DROP TYPE "public"."enum__encounters_v_version_rating_scope";
  DROP TYPE "public"."enum__encounters_v_version_origin";
  DROP TYPE "public"."enum_inquiries_status";
  DROP TYPE "public"."enum__inquiries_v_version_status";
  DROP TYPE "public"."enum_projects_status";
  DROP TYPE "public"."enum__projects_v_version_status";`)
}
