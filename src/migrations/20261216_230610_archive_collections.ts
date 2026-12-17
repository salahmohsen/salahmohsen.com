import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`CREATE EXTENSION IF NOT EXISTS vector;`)
  await db.execute(sql`CREATE EXTENSION IF NOT EXISTS pg_trgm;`)
  await db.execute(sql`
   CREATE TYPE "public"."enum_entries_kind" AS ENUM('diary', 'reflection', 'dream', 'poem', 'correspondence');
  CREATE TYPE "public"."enum_entries_date_precision" AS ENUM('exact', 'month', 'year', 'circa', 'undated');
  CREATE TYPE "public"."enum_entries_language" AS ENUM('ar-eg', 'ar-msa', 'en', 'mixed');
  CREATE TYPE "public"."enum__entries_v_version_kind" AS ENUM('diary', 'reflection', 'dream', 'poem', 'correspondence');
  CREATE TYPE "public"."enum__entries_v_version_date_precision" AS ENUM('exact', 'month', 'year', 'circa', 'undated');
  CREATE TYPE "public"."enum__entries_v_version_language" AS ENUM('ar-eg', 'ar-msa', 'en', 'mixed');
  CREATE TYPE "public"."enum_works_type" AS ENUM('book', 'film', 'series', 'poem', 'essay', 'podcast', 'other');
  CREATE TYPE "public"."enum_works_language" AS ENUM('ar-eg', 'ar-msa', 'en', 'mixed');
  CREATE TYPE "public"."enum_works_status" AS ENUM('want', 'in-progress', 'finished', 'abandoned');
  CREATE TYPE "public"."enum_people_review_status" AS ENUM('proposed', 'verified', 'merged');
  CREATE TYPE "public"."enum_life_events_date_precision" AS ENUM('exact', 'month', 'year', 'circa', 'undated');
  CREATE TYPE "public"."enum_life_events_status" AS ENUM('proposed', 'confirmed', 'dismissed');
  CREATE TYPE "public"."enum_claims_kind" AS ENUM('claim', 'observation', 'question');
  CREATE TYPE "public"."enum_claims_language" AS ENUM('ar-eg', 'ar-msa', 'en', 'mixed');
  CREATE TYPE "public"."enum_mentions_voice_type" AS ENUM('self', 'work', 'external-person');
  CREATE TYPE "public"."enum_mentions_stance" AS ENUM('assert', 'lean', 'hunch', 'reject');
  CREATE TYPE "public"."enum_mentions_language" AS ENUM('ar-eg', 'ar-msa', 'en', 'mixed');
  CREATE TYPE "public"."enum_connections_type" AS ENUM('supports', 'tension', 'evolves-from', 'recurs', 'answers');
  CREATE TYPE "public"."enum_connections_origin" AS ENUM('intra-entry', 'cross-entry', 'manual');
  CREATE TYPE "public"."enum_connections_status" AS ENUM('proposed', 'confirmed', 'dismissed');
  CREATE TYPE "public"."enum_creative_seeds_status" AS ENUM('incubating', 'ready', 'in-progress', 'published', 'compost');
  CREATE TYPE "public"."enum_creative_seeds_seed_type" AS ENUM('convergence', 'tension', 'arc', 'stale-spark');
  CREATE TYPE "public"."enum_creative_seeds_medium" AS ENUM('undecided', 'essay', 'photography', 'film', 'project');
  CREATE TYPE "public"."enum__creative_seeds_v_version_status" AS ENUM('incubating', 'ready', 'in-progress', 'published', 'compost');
  CREATE TYPE "public"."enum__creative_seeds_v_version_seed_type" AS ENUM('convergence', 'tension', 'arc', 'stale-spark');
  CREATE TYPE "public"."enum__creative_seeds_v_version_medium" AS ENUM('undecided', 'essay', 'photography', 'film', 'project');
  CREATE TYPE "public"."enum_payload_query_presets_access_read_constraint" AS ENUM('everyone', 'onlyMe', 'specificUsers');
  CREATE TYPE "public"."enum_payload_query_presets_access_update_constraint" AS ENUM('everyone', 'onlyMe', 'specificUsers');
  CREATE TYPE "public"."enum_payload_query_presets_access_delete_constraint" AS ENUM('everyone', 'onlyMe', 'specificUsers');
  CREATE TYPE "public"."enum_payload_query_presets_related_collection" AS ENUM('entries', 'life-events', 'connections', 'creative-seeds');
  CREATE TABLE "entries" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"title" varchar NOT NULL,
  	"kind" "enum_entries_kind" NOT NULL,
  	"body" varchar NOT NULL,
  	"occurred_at" timestamp(3) with time zone,
  	"date_precision" "enum_entries_date_precision" DEFAULT 'exact',
  	"observed_at" timestamp(3) with time zone,
  	"source_url" varchar,
  	"correspondence_sender" varchar,
  	"correspondence_recipient" varchar,
  	"correspondence_thread_ref" varchar,
  	"needs_review" boolean DEFAULT false,
  	"language" "enum_entries_language" DEFAULT 'ar-eg',
  	"processing_content_fingerprint" varchar,
  	"processing_last_extracted_fingerprint" varchar,
  	"processing_import_ref" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"deleted_at" timestamp(3) with time zone
  );
  
  CREATE TABLE "entries_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"works_id" integer,
  	"people_id" integer,
  	"private_media_id" integer,
  	"users_id" integer,
  	"agents_id" integer
  );
  
  CREATE TABLE "_entries_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"parent_id" integer,
  	"version_title" varchar NOT NULL,
  	"version_kind" "enum__entries_v_version_kind" NOT NULL,
  	"version_body" varchar NOT NULL,
  	"version_occurred_at" timestamp(3) with time zone,
  	"version_date_precision" "enum__entries_v_version_date_precision" DEFAULT 'exact',
  	"version_observed_at" timestamp(3) with time zone,
  	"version_source_url" varchar,
  	"version_correspondence_sender" varchar,
  	"version_correspondence_recipient" varchar,
  	"version_correspondence_thread_ref" varchar,
  	"version_needs_review" boolean DEFAULT false,
  	"version_language" "enum__entries_v_version_language" DEFAULT 'ar-eg',
  	"version_processing_content_fingerprint" varchar,
  	"version_processing_last_extracted_fingerprint" varchar,
  	"version_processing_import_ref" varchar,
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"version_deleted_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "_entries_v_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"works_id" integer,
  	"people_id" integer,
  	"private_media_id" integer,
  	"users_id" integer,
  	"agents_id" integer
  );
  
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
  
  CREATE TABLE "people_aliases" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"value" varchar NOT NULL,
  	"_uuid" varchar
  );
  
  CREATE TABLE "people" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"name" varchar NOT NULL,
  	"role_label" varchar,
  	"merged_into_id" integer,
  	"notes" varchar,
  	"review_status" "enum_people_review_status" DEFAULT 'proposed',
  	"is_role_placeholder" boolean DEFAULT false,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "people_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"users_id" integer,
  	"agents_id" integer
  );
  
  CREATE TABLE "life_events" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"title" varchar NOT NULL,
  	"occurred_at" timestamp(3) with time zone,
  	"date_precision" "enum_life_events_date_precision" DEFAULT 'exact',
  	"era" varchar,
  	"date_provenance_anchor_phrase" varchar,
  	"date_provenance_computed_from" varchar,
  	"possible_duplicate_of_id" integer,
  	"status" "enum_life_events_status" DEFAULT 'proposed',
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "life_events_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"entries_id" integer,
  	"people_id" integer,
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
  
  CREATE TABLE "claims" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"kind" "enum_claims_kind" NOT NULL,
  	"language" "enum_claims_language" NOT NULL,
  	"statement" varchar NOT NULL,
  	"search_index_english_pivot" varchar,
  	"search_index_normalized_arabic" varchar,
  	"search_index_embedding_model" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"embedding" vector(1024)
  );
  
  CREATE TABLE "claims_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"users_id" integer,
  	"agents_id" integer
  );
  
  CREATE TABLE "mentions" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"verbatim_excerpt" varchar NOT NULL,
  	"entry_id" integer NOT NULL,
  	"claim_id" integer NOT NULL,
  	"voice_type" "enum_mentions_voice_type" NOT NULL,
  	"stance" "enum_mentions_stance",
  	"work_id" integer,
  	"person_id" integer,
  	"speaker_label" varchar,
  	"language" "enum_mentions_language",
  	"occurred_at" timestamp(3) with time zone,
  	"observed_at" timestamp(3) with time zone,
  	"always_on_candidate" boolean DEFAULT false,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "mentions_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"users_id" integer,
  	"agents_id" integer
  );
  
  CREATE TABLE "connections" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"source_claim_id" integer NOT NULL,
  	"type" "enum_connections_type" NOT NULL,
  	"target_claim_id" integer NOT NULL,
  	"rationale" varchar,
  	"origin" "enum_connections_origin" DEFAULT 'cross-entry',
  	"status" "enum_connections_status" DEFAULT 'proposed',
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "connections_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"users_id" integer,
  	"agents_id" integer
  );
  
  CREATE TABLE "creative_seeds_structural_questions" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"question" varchar NOT NULL,
  	"_uuid" varchar
  );
  
  CREATE TABLE "creative_seeds" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"working_question" varchar NOT NULL,
  	"status" "enum_creative_seeds_status" DEFAULT 'incubating',
  	"seed_type" "enum_creative_seeds_seed_type" NOT NULL,
  	"medium" "enum_creative_seeds_medium" DEFAULT 'undecided',
  	"score" numeric,
  	"last_activity_at" timestamp(3) with time zone,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"deleted_at" timestamp(3) with time zone
  );
  
  CREATE TABLE "creative_seeds_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"entries_id" integer,
  	"works_id" integer,
  	"claims_id" integer,
  	"mentions_id" integer,
  	"connections_id" integer,
  	"users_id" integer,
  	"agents_id" integer
  );
  
  CREATE TABLE "_creative_seeds_v_version_structural_questions" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"question" varchar NOT NULL,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_creative_seeds_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"parent_id" integer,
  	"version_working_question" varchar NOT NULL,
  	"version_status" "enum__creative_seeds_v_version_status" DEFAULT 'incubating',
  	"version_seed_type" "enum__creative_seeds_v_version_seed_type" NOT NULL,
  	"version_medium" "enum__creative_seeds_v_version_medium" DEFAULT 'undecided',
  	"version_score" numeric,
  	"version_last_activity_at" timestamp(3) with time zone,
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"version_deleted_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "_creative_seeds_v_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"entries_id" integer,
  	"works_id" integer,
  	"claims_id" integer,
  	"mentions_id" integer,
  	"connections_id" integer,
  	"users_id" integer,
  	"agents_id" integer
  );
  
  CREATE TABLE "payload_query_presets" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"title" varchar NOT NULL,
  	"group_by" varchar,
  	"columns" jsonb,
  	"where" jsonb,
  	"is_shared" boolean DEFAULT false,
  	"access_read_constraint" "enum_payload_query_presets_access_read_constraint" DEFAULT 'onlyMe',
  	"access_update_constraint" "enum_payload_query_presets_access_update_constraint" DEFAULT 'onlyMe',
  	"access_delete_constraint" "enum_payload_query_presets_access_delete_constraint" DEFAULT 'onlyMe',
  	"related_collection" "enum_payload_query_presets_related_collection" NOT NULL,
  	"is_temp" boolean,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "payload_query_presets_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"users_id" integer
  );
  
  CREATE TABLE "archive_profile" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"birth_date" timestamp(3) with time zone,
  	"updated_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone
  );
  
  CREATE TABLE "archive_profile_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"users_id" integer,
  	"agents_id" integer
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "entries_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "works_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "people_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "life_events_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "claims_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "mentions_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "connections_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "creative_seeds_id" integer;
  ALTER TABLE "entries_rels" ADD CONSTRAINT "entries_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "entries_rels" ADD CONSTRAINT "entries_rels_works_fk" FOREIGN KEY ("works_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "entries_rels" ADD CONSTRAINT "entries_rels_people_fk" FOREIGN KEY ("people_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "entries_rels" ADD CONSTRAINT "entries_rels_private_media_fk" FOREIGN KEY ("private_media_id") REFERENCES "public"."private_media"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "entries_rels" ADD CONSTRAINT "entries_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "entries_rels" ADD CONSTRAINT "entries_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_entries_v" ADD CONSTRAINT "_entries_v_parent_id_entries_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entries"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_entries_v_rels" ADD CONSTRAINT "_entries_v_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_entries_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_entries_v_rels" ADD CONSTRAINT "_entries_v_rels_works_fk" FOREIGN KEY ("works_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_entries_v_rels" ADD CONSTRAINT "_entries_v_rels_people_fk" FOREIGN KEY ("people_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_entries_v_rels" ADD CONSTRAINT "_entries_v_rels_private_media_fk" FOREIGN KEY ("private_media_id") REFERENCES "public"."private_media"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_entries_v_rels" ADD CONSTRAINT "_entries_v_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_entries_v_rels" ADD CONSTRAINT "_entries_v_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "works_aliases" ADD CONSTRAINT "works_aliases_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "works_rels" ADD CONSTRAINT "works_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "works_rels" ADD CONSTRAINT "works_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "works_rels" ADD CONSTRAINT "works_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "people_aliases" ADD CONSTRAINT "people_aliases_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "people" ADD CONSTRAINT "people_merged_into_id_people_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "people_rels" ADD CONSTRAINT "people_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "people_rels" ADD CONSTRAINT "people_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "people_rels" ADD CONSTRAINT "people_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "life_events" ADD CONSTRAINT "life_events_possible_duplicate_of_id_life_events_id_fk" FOREIGN KEY ("possible_duplicate_of_id") REFERENCES "public"."life_events"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "life_events_rels" ADD CONSTRAINT "life_events_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."life_events"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "life_events_rels" ADD CONSTRAINT "life_events_rels_entries_fk" FOREIGN KEY ("entries_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "life_events_rels" ADD CONSTRAINT "life_events_rels_people_fk" FOREIGN KEY ("people_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "life_events_rels" ADD CONSTRAINT "life_events_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "life_events_rels" ADD CONSTRAINT "life_events_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "claims_aliases" ADD CONSTRAINT "claims_aliases_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."claims"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "claims_rels" ADD CONSTRAINT "claims_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."claims"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "claims_rels" ADD CONSTRAINT "claims_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "claims_rels" ADD CONSTRAINT "claims_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "mentions" ADD CONSTRAINT "mentions_entry_id_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."entries"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "mentions" ADD CONSTRAINT "mentions_claim_id_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "mentions" ADD CONSTRAINT "mentions_work_id_works_id_fk" FOREIGN KEY ("work_id") REFERENCES "public"."works"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "mentions" ADD CONSTRAINT "mentions_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "mentions_rels" ADD CONSTRAINT "mentions_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."mentions"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "mentions_rels" ADD CONSTRAINT "mentions_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "mentions_rels" ADD CONSTRAINT "mentions_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "connections" ADD CONSTRAINT "connections_source_claim_id_claims_id_fk" FOREIGN KEY ("source_claim_id") REFERENCES "public"."claims"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "connections" ADD CONSTRAINT "connections_target_claim_id_claims_id_fk" FOREIGN KEY ("target_claim_id") REFERENCES "public"."claims"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "connections_rels" ADD CONSTRAINT "connections_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."connections"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "connections_rels" ADD CONSTRAINT "connections_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "connections_rels" ADD CONSTRAINT "connections_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "creative_seeds_structural_questions" ADD CONSTRAINT "creative_seeds_structural_questions_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."creative_seeds"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "creative_seeds_rels" ADD CONSTRAINT "creative_seeds_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."creative_seeds"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "creative_seeds_rels" ADD CONSTRAINT "creative_seeds_rels_entries_fk" FOREIGN KEY ("entries_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "creative_seeds_rels" ADD CONSTRAINT "creative_seeds_rels_works_fk" FOREIGN KEY ("works_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "creative_seeds_rels" ADD CONSTRAINT "creative_seeds_rels_claims_fk" FOREIGN KEY ("claims_id") REFERENCES "public"."claims"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "creative_seeds_rels" ADD CONSTRAINT "creative_seeds_rels_mentions_fk" FOREIGN KEY ("mentions_id") REFERENCES "public"."mentions"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "creative_seeds_rels" ADD CONSTRAINT "creative_seeds_rels_connections_fk" FOREIGN KEY ("connections_id") REFERENCES "public"."connections"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "creative_seeds_rels" ADD CONSTRAINT "creative_seeds_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "creative_seeds_rels" ADD CONSTRAINT "creative_seeds_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_creative_seeds_v_version_structural_questions" ADD CONSTRAINT "_creative_seeds_v_version_structural_questions_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_creative_seeds_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_creative_seeds_v" ADD CONSTRAINT "_creative_seeds_v_parent_id_creative_seeds_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."creative_seeds"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_creative_seeds_v_rels" ADD CONSTRAINT "_creative_seeds_v_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_creative_seeds_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_creative_seeds_v_rels" ADD CONSTRAINT "_creative_seeds_v_rels_entries_fk" FOREIGN KEY ("entries_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_creative_seeds_v_rels" ADD CONSTRAINT "_creative_seeds_v_rels_works_fk" FOREIGN KEY ("works_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_creative_seeds_v_rels" ADD CONSTRAINT "_creative_seeds_v_rels_claims_fk" FOREIGN KEY ("claims_id") REFERENCES "public"."claims"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_creative_seeds_v_rels" ADD CONSTRAINT "_creative_seeds_v_rels_mentions_fk" FOREIGN KEY ("mentions_id") REFERENCES "public"."mentions"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_creative_seeds_v_rels" ADD CONSTRAINT "_creative_seeds_v_rels_connections_fk" FOREIGN KEY ("connections_id") REFERENCES "public"."connections"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_creative_seeds_v_rels" ADD CONSTRAINT "_creative_seeds_v_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_creative_seeds_v_rels" ADD CONSTRAINT "_creative_seeds_v_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_query_presets_rels" ADD CONSTRAINT "payload_query_presets_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."payload_query_presets"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_query_presets_rels" ADD CONSTRAINT "payload_query_presets_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "archive_profile_rels" ADD CONSTRAINT "archive_profile_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."archive_profile"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "archive_profile_rels" ADD CONSTRAINT "archive_profile_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "archive_profile_rels" ADD CONSTRAINT "archive_profile_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "entries_updated_at_idx" ON "entries" USING btree ("updated_at");
  CREATE INDEX "entries_created_at_idx" ON "entries" USING btree ("created_at");
  CREATE INDEX "entries_deleted_at_idx" ON "entries" USING btree ("deleted_at");
  CREATE INDEX "entries_rels_order_idx" ON "entries_rels" USING btree ("order");
  CREATE INDEX "entries_rels_parent_idx" ON "entries_rels" USING btree ("parent_id");
  CREATE INDEX "entries_rels_path_idx" ON "entries_rels" USING btree ("path");
  CREATE INDEX "entries_rels_works_id_idx" ON "entries_rels" USING btree ("works_id");
  CREATE INDEX "entries_rels_people_id_idx" ON "entries_rels" USING btree ("people_id");
  CREATE INDEX "entries_rels_private_media_id_idx" ON "entries_rels" USING btree ("private_media_id");
  CREATE INDEX "entries_rels_users_id_idx" ON "entries_rels" USING btree ("users_id");
  CREATE INDEX "entries_rels_agents_id_idx" ON "entries_rels" USING btree ("agents_id");
  CREATE INDEX "_entries_v_parent_idx" ON "_entries_v" USING btree ("parent_id");
  CREATE INDEX "_entries_v_version_version_updated_at_idx" ON "_entries_v" USING btree ("version_updated_at");
  CREATE INDEX "_entries_v_version_version_created_at_idx" ON "_entries_v" USING btree ("version_created_at");
  CREATE INDEX "_entries_v_version_version_deleted_at_idx" ON "_entries_v" USING btree ("version_deleted_at");
  CREATE INDEX "_entries_v_created_at_idx" ON "_entries_v" USING btree ("created_at");
  CREATE INDEX "_entries_v_updated_at_idx" ON "_entries_v" USING btree ("updated_at");
  CREATE INDEX "_entries_v_rels_order_idx" ON "_entries_v_rels" USING btree ("order");
  CREATE INDEX "_entries_v_rels_parent_idx" ON "_entries_v_rels" USING btree ("parent_id");
  CREATE INDEX "_entries_v_rels_path_idx" ON "_entries_v_rels" USING btree ("path");
  CREATE INDEX "_entries_v_rels_works_id_idx" ON "_entries_v_rels" USING btree ("works_id");
  CREATE INDEX "_entries_v_rels_people_id_idx" ON "_entries_v_rels" USING btree ("people_id");
  CREATE INDEX "_entries_v_rels_private_media_id_idx" ON "_entries_v_rels" USING btree ("private_media_id");
  CREATE INDEX "_entries_v_rels_users_id_idx" ON "_entries_v_rels" USING btree ("users_id");
  CREATE INDEX "_entries_v_rels_agents_id_idx" ON "_entries_v_rels" USING btree ("agents_id");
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
  CREATE INDEX "people_aliases_order_idx" ON "people_aliases" USING btree ("_order");
  CREATE INDEX "people_aliases_parent_id_idx" ON "people_aliases" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "people_aliases_parent_uuid_idx" ON "people_aliases" USING btree ("_parent_id","_uuid");
  CREATE INDEX "people_merged_into_idx" ON "people" USING btree ("merged_into_id");
  CREATE INDEX "people_updated_at_idx" ON "people" USING btree ("updated_at");
  CREATE INDEX "people_created_at_idx" ON "people" USING btree ("created_at");
  CREATE INDEX "people_rels_order_idx" ON "people_rels" USING btree ("order");
  CREATE INDEX "people_rels_parent_idx" ON "people_rels" USING btree ("parent_id");
  CREATE INDEX "people_rels_path_idx" ON "people_rels" USING btree ("path");
  CREATE INDEX "people_rels_users_id_idx" ON "people_rels" USING btree ("users_id");
  CREATE INDEX "people_rels_agents_id_idx" ON "people_rels" USING btree ("agents_id");
  CREATE INDEX "life_events_possible_duplicate_of_idx" ON "life_events" USING btree ("possible_duplicate_of_id");
  CREATE INDEX "life_events_updated_at_idx" ON "life_events" USING btree ("updated_at");
  CREATE INDEX "life_events_created_at_idx" ON "life_events" USING btree ("created_at");
  CREATE INDEX "life_events_rels_order_idx" ON "life_events_rels" USING btree ("order");
  CREATE INDEX "life_events_rels_parent_idx" ON "life_events_rels" USING btree ("parent_id");
  CREATE INDEX "life_events_rels_path_idx" ON "life_events_rels" USING btree ("path");
  CREATE INDEX "life_events_rels_entries_id_idx" ON "life_events_rels" USING btree ("entries_id");
  CREATE INDEX "life_events_rels_people_id_idx" ON "life_events_rels" USING btree ("people_id");
  CREATE INDEX "life_events_rels_users_id_idx" ON "life_events_rels" USING btree ("users_id");
  CREATE INDEX "life_events_rels_agents_id_idx" ON "life_events_rels" USING btree ("agents_id");
  CREATE INDEX "claims_aliases_order_idx" ON "claims_aliases" USING btree ("_order");
  CREATE INDEX "claims_aliases_parent_id_idx" ON "claims_aliases" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "claims_aliases_parent_uuid_idx" ON "claims_aliases" USING btree ("_parent_id","_uuid");
  CREATE INDEX "claims_updated_at_idx" ON "claims" USING btree ("updated_at");
  CREATE INDEX "claims_created_at_idx" ON "claims" USING btree ("created_at");
  CREATE INDEX "claims_embedding_idx" ON "claims" USING hnsw ("embedding" vector_cosine_ops);
  CREATE INDEX "claims_rels_order_idx" ON "claims_rels" USING btree ("order");
  CREATE INDEX "claims_rels_parent_idx" ON "claims_rels" USING btree ("parent_id");
  CREATE INDEX "claims_rels_path_idx" ON "claims_rels" USING btree ("path");
  CREATE INDEX "claims_rels_users_id_idx" ON "claims_rels" USING btree ("users_id");
  CREATE INDEX "claims_rels_agents_id_idx" ON "claims_rels" USING btree ("agents_id");
  CREATE INDEX "mentions_entry_idx" ON "mentions" USING btree ("entry_id");
  CREATE INDEX "mentions_claim_idx" ON "mentions" USING btree ("claim_id");
  CREATE INDEX "mentions_work_idx" ON "mentions" USING btree ("work_id");
  CREATE INDEX "mentions_person_idx" ON "mentions" USING btree ("person_id");
  CREATE INDEX "mentions_updated_at_idx" ON "mentions" USING btree ("updated_at");
  CREATE INDEX "mentions_created_at_idx" ON "mentions" USING btree ("created_at");
  CREATE INDEX "mentions_rels_order_idx" ON "mentions_rels" USING btree ("order");
  CREATE INDEX "mentions_rels_parent_idx" ON "mentions_rels" USING btree ("parent_id");
  CREATE INDEX "mentions_rels_path_idx" ON "mentions_rels" USING btree ("path");
  CREATE INDEX "mentions_rels_users_id_idx" ON "mentions_rels" USING btree ("users_id");
  CREATE INDEX "mentions_rels_agents_id_idx" ON "mentions_rels" USING btree ("agents_id");
  CREATE INDEX "connections_source_claim_idx" ON "connections" USING btree ("source_claim_id");
  CREATE INDEX "connections_target_claim_idx" ON "connections" USING btree ("target_claim_id");
  CREATE INDEX "connections_updated_at_idx" ON "connections" USING btree ("updated_at");
  CREATE INDEX "connections_created_at_idx" ON "connections" USING btree ("created_at");
  CREATE INDEX "connections_rels_order_idx" ON "connections_rels" USING btree ("order");
  CREATE INDEX "connections_rels_parent_idx" ON "connections_rels" USING btree ("parent_id");
  CREATE INDEX "connections_rels_path_idx" ON "connections_rels" USING btree ("path");
  CREATE INDEX "connections_rels_users_id_idx" ON "connections_rels" USING btree ("users_id");
  CREATE INDEX "connections_rels_agents_id_idx" ON "connections_rels" USING btree ("agents_id");
  CREATE INDEX "creative_seeds_structural_questions_order_idx" ON "creative_seeds_structural_questions" USING btree ("_order");
  CREATE INDEX "creative_seeds_structural_questions_parent_id_idx" ON "creative_seeds_structural_questions" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "creative_seeds_structural_questions_parent_uuid_idx" ON "creative_seeds_structural_questions" USING btree ("_parent_id","_uuid");
  CREATE INDEX "creative_seeds_updated_at_idx" ON "creative_seeds" USING btree ("updated_at");
  CREATE INDEX "creative_seeds_created_at_idx" ON "creative_seeds" USING btree ("created_at");
  CREATE INDEX "creative_seeds_deleted_at_idx" ON "creative_seeds" USING btree ("deleted_at");
  CREATE INDEX "creative_seeds_rels_order_idx" ON "creative_seeds_rels" USING btree ("order");
  CREATE INDEX "creative_seeds_rels_parent_idx" ON "creative_seeds_rels" USING btree ("parent_id");
  CREATE INDEX "creative_seeds_rels_path_idx" ON "creative_seeds_rels" USING btree ("path");
  CREATE INDEX "creative_seeds_rels_entries_id_idx" ON "creative_seeds_rels" USING btree ("entries_id");
  CREATE INDEX "creative_seeds_rels_works_id_idx" ON "creative_seeds_rels" USING btree ("works_id");
  CREATE INDEX "creative_seeds_rels_claims_id_idx" ON "creative_seeds_rels" USING btree ("claims_id");
  CREATE INDEX "creative_seeds_rels_mentions_id_idx" ON "creative_seeds_rels" USING btree ("mentions_id");
  CREATE INDEX "creative_seeds_rels_connections_id_idx" ON "creative_seeds_rels" USING btree ("connections_id");
  CREATE INDEX "creative_seeds_rels_users_id_idx" ON "creative_seeds_rels" USING btree ("users_id");
  CREATE INDEX "creative_seeds_rels_agents_id_idx" ON "creative_seeds_rels" USING btree ("agents_id");
  CREATE INDEX "_creative_seeds_v_version_structural_questions_order_idx" ON "_creative_seeds_v_version_structural_questions" USING btree ("_order");
  CREATE INDEX "_creative_seeds_v_version_structural_questions_parent_id_idx" ON "_creative_seeds_v_version_structural_questions" USING btree ("_parent_id");
  CREATE INDEX "_creative_seeds_v_parent_idx" ON "_creative_seeds_v" USING btree ("parent_id");
  CREATE INDEX "_creative_seeds_v_version_version_updated_at_idx" ON "_creative_seeds_v" USING btree ("version_updated_at");
  CREATE INDEX "_creative_seeds_v_version_version_created_at_idx" ON "_creative_seeds_v" USING btree ("version_created_at");
  CREATE INDEX "_creative_seeds_v_version_version_deleted_at_idx" ON "_creative_seeds_v" USING btree ("version_deleted_at");
  CREATE INDEX "_creative_seeds_v_created_at_idx" ON "_creative_seeds_v" USING btree ("created_at");
  CREATE INDEX "_creative_seeds_v_updated_at_idx" ON "_creative_seeds_v" USING btree ("updated_at");
  CREATE INDEX "_creative_seeds_v_rels_order_idx" ON "_creative_seeds_v_rels" USING btree ("order");
  CREATE INDEX "_creative_seeds_v_rels_parent_idx" ON "_creative_seeds_v_rels" USING btree ("parent_id");
  CREATE INDEX "_creative_seeds_v_rels_path_idx" ON "_creative_seeds_v_rels" USING btree ("path");
  CREATE INDEX "_creative_seeds_v_rels_entries_id_idx" ON "_creative_seeds_v_rels" USING btree ("entries_id");
  CREATE INDEX "_creative_seeds_v_rels_works_id_idx" ON "_creative_seeds_v_rels" USING btree ("works_id");
  CREATE INDEX "_creative_seeds_v_rels_claims_id_idx" ON "_creative_seeds_v_rels" USING btree ("claims_id");
  CREATE INDEX "_creative_seeds_v_rels_mentions_id_idx" ON "_creative_seeds_v_rels" USING btree ("mentions_id");
  CREATE INDEX "_creative_seeds_v_rels_connections_id_idx" ON "_creative_seeds_v_rels" USING btree ("connections_id");
  CREATE INDEX "_creative_seeds_v_rels_users_id_idx" ON "_creative_seeds_v_rels" USING btree ("users_id");
  CREATE INDEX "_creative_seeds_v_rels_agents_id_idx" ON "_creative_seeds_v_rels" USING btree ("agents_id");
  CREATE INDEX "payload_query_presets_updated_at_idx" ON "payload_query_presets" USING btree ("updated_at");
  CREATE INDEX "payload_query_presets_created_at_idx" ON "payload_query_presets" USING btree ("created_at");
  CREATE INDEX "payload_query_presets_rels_order_idx" ON "payload_query_presets_rels" USING btree ("order");
  CREATE INDEX "payload_query_presets_rels_parent_idx" ON "payload_query_presets_rels" USING btree ("parent_id");
  CREATE INDEX "payload_query_presets_rels_path_idx" ON "payload_query_presets_rels" USING btree ("path");
  CREATE INDEX "payload_query_presets_rels_users_id_idx" ON "payload_query_presets_rels" USING btree ("users_id");
  CREATE INDEX "archive_profile_rels_order_idx" ON "archive_profile_rels" USING btree ("order");
  CREATE INDEX "archive_profile_rels_parent_idx" ON "archive_profile_rels" USING btree ("parent_id");
  CREATE INDEX "archive_profile_rels_path_idx" ON "archive_profile_rels" USING btree ("path");
  CREATE INDEX "archive_profile_rels_users_id_idx" ON "archive_profile_rels" USING btree ("users_id");
  CREATE INDEX "archive_profile_rels_agents_id_idx" ON "archive_profile_rels" USING btree ("agents_id");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_entries_fk" FOREIGN KEY ("entries_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_works_fk" FOREIGN KEY ("works_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_people_fk" FOREIGN KEY ("people_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_life_events_fk" FOREIGN KEY ("life_events_id") REFERENCES "public"."life_events"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_claims_fk" FOREIGN KEY ("claims_id") REFERENCES "public"."claims"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_mentions_fk" FOREIGN KEY ("mentions_id") REFERENCES "public"."mentions"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_connections_fk" FOREIGN KEY ("connections_id") REFERENCES "public"."connections"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_creative_seeds_fk" FOREIGN KEY ("creative_seeds_id") REFERENCES "public"."creative_seeds"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_entries_id_idx" ON "payload_locked_documents_rels" USING btree ("entries_id");
  CREATE INDEX "payload_locked_documents_rels_works_id_idx" ON "payload_locked_documents_rels" USING btree ("works_id");
  CREATE INDEX "payload_locked_documents_rels_people_id_idx" ON "payload_locked_documents_rels" USING btree ("people_id");
  CREATE INDEX "payload_locked_documents_rels_life_events_id_idx" ON "payload_locked_documents_rels" USING btree ("life_events_id");
  CREATE INDEX "payload_locked_documents_rels_claims_id_idx" ON "payload_locked_documents_rels" USING btree ("claims_id");
  CREATE INDEX "payload_locked_documents_rels_mentions_id_idx" ON "payload_locked_documents_rels" USING btree ("mentions_id");
  CREATE INDEX "payload_locked_documents_rels_connections_id_idx" ON "payload_locked_documents_rels" USING btree ("connections_id");
  CREATE INDEX "payload_locked_documents_rels_creative_seeds_id_idx" ON "payload_locked_documents_rels" USING btree ("creative_seeds_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_entries_fk";
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_works_fk";
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_people_fk";
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_life_events_fk";
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_claims_fk";
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_mentions_fk";
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_connections_fk";
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_creative_seeds_fk";
   ALTER TABLE "entries" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "entries_rels" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "_entries_v" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "_entries_v_rels" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "works_aliases" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "works" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "works_rels" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "people_aliases" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "people" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "people_rels" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "life_events" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "life_events_rels" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "claims_aliases" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "claims" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "claims_rels" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "mentions" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "mentions_rels" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "connections" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "connections_rels" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "creative_seeds_structural_questions" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "creative_seeds" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "creative_seeds_rels" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "_creative_seeds_v_version_structural_questions" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "_creative_seeds_v" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "_creative_seeds_v_rels" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "payload_query_presets" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "payload_query_presets_rels" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "archive_profile" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "archive_profile_rels" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "entries" CASCADE;
  DROP TABLE "entries_rels" CASCADE;
  DROP TABLE "_entries_v" CASCADE;
  DROP TABLE "_entries_v_rels" CASCADE;
  DROP TABLE "works_aliases" CASCADE;
  DROP TABLE "works" CASCADE;
  DROP TABLE "works_rels" CASCADE;
  DROP TABLE "people_aliases" CASCADE;
  DROP TABLE "people" CASCADE;
  DROP TABLE "people_rels" CASCADE;
  DROP TABLE "life_events" CASCADE;
  DROP TABLE "life_events_rels" CASCADE;
  DROP TABLE "claims_aliases" CASCADE;
  DROP TABLE "claims" CASCADE;
  DROP TABLE "claims_rels" CASCADE;
  DROP TABLE "mentions" CASCADE;
  DROP TABLE "mentions_rels" CASCADE;
  DROP TABLE "connections" CASCADE;
  DROP TABLE "connections_rels" CASCADE;
  DROP TABLE "creative_seeds_structural_questions" CASCADE;
  DROP TABLE "creative_seeds" CASCADE;
  DROP TABLE "creative_seeds_rels" CASCADE;
  DROP TABLE "_creative_seeds_v_version_structural_questions" CASCADE;
  DROP TABLE "_creative_seeds_v" CASCADE;
  DROP TABLE "_creative_seeds_v_rels" CASCADE;
  DROP TABLE "payload_query_presets" CASCADE;
  DROP TABLE "payload_query_presets_rels" CASCADE;
  DROP TABLE "archive_profile" CASCADE;
  DROP TABLE "archive_profile_rels" CASCADE;
  
  
  
  
  
  
  
  
  DROP INDEX "payload_locked_documents_rels_entries_id_idx";
  DROP INDEX "payload_locked_documents_rels_works_id_idx";
  DROP INDEX "payload_locked_documents_rels_people_id_idx";
  DROP INDEX "payload_locked_documents_rels_life_events_id_idx";
  DROP INDEX "payload_locked_documents_rels_claims_id_idx";
  DROP INDEX "payload_locked_documents_rels_mentions_id_idx";
  DROP INDEX "payload_locked_documents_rels_connections_id_idx";
  DROP INDEX "payload_locked_documents_rels_creative_seeds_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "entries_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "works_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "people_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "life_events_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "claims_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "mentions_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "connections_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "creative_seeds_id";
  DROP TYPE "public"."enum_entries_kind";
  DROP TYPE "public"."enum_entries_date_precision";
  DROP TYPE "public"."enum_entries_language";
  DROP TYPE "public"."enum__entries_v_version_kind";
  DROP TYPE "public"."enum__entries_v_version_date_precision";
  DROP TYPE "public"."enum__entries_v_version_language";
  DROP TYPE "public"."enum_works_type";
  DROP TYPE "public"."enum_works_language";
  DROP TYPE "public"."enum_works_status";
  DROP TYPE "public"."enum_people_review_status";
  DROP TYPE "public"."enum_life_events_date_precision";
  DROP TYPE "public"."enum_life_events_status";
  DROP TYPE "public"."enum_claims_kind";
  DROP TYPE "public"."enum_claims_language";
  DROP TYPE "public"."enum_mentions_voice_type";
  DROP TYPE "public"."enum_mentions_stance";
  DROP TYPE "public"."enum_mentions_language";
  DROP TYPE "public"."enum_connections_type";
  DROP TYPE "public"."enum_connections_origin";
  DROP TYPE "public"."enum_connections_status";
  DROP TYPE "public"."enum_creative_seeds_status";
  DROP TYPE "public"."enum_creative_seeds_seed_type";
  DROP TYPE "public"."enum_creative_seeds_medium";
  DROP TYPE "public"."enum__creative_seeds_v_version_status";
  DROP TYPE "public"."enum__creative_seeds_v_version_seed_type";
  DROP TYPE "public"."enum__creative_seeds_v_version_medium";
  DROP TYPE "public"."enum_payload_query_presets_access_read_constraint";
  DROP TYPE "public"."enum_payload_query_presets_access_update_constraint";
  DROP TYPE "public"."enum_payload_query_presets_access_delete_constraint";
  DROP TYPE "public"."enum_payload_query_presets_related_collection";`)
}
