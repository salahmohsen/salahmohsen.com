import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`CREATE EXTENSION IF NOT EXISTS vector;`)
  await db.execute(sql`CREATE EXTENSION IF NOT EXISTS pg_trgm;`)
  await db.execute(sql`
   CREATE TABLE "agents" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"name" varchar NOT NULL,
  	"notes" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"api_key" varchar,
  	"api_key_last4" varchar,
  	"api_key_index" varchar
  );
  
  CREATE TABLE "agents_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"users_id" integer,
  	"agents_id" integer
  );
  
  ALTER TABLE "users_rels" ADD COLUMN "agents_id" integer;
  ALTER TABLE "media_rels" ADD COLUMN "agents_id" integer;
  ALTER TABLE "_media_v_rels" ADD COLUMN "agents_id" integer;
  ALTER TABLE "private_media_rels" ADD COLUMN "agents_id" integer;
  ALTER TABLE "_private_media_v_rels" ADD COLUMN "agents_id" integer;
  ALTER TABLE "folders_rels" ADD COLUMN "agents_id" integer;
  ALTER TABLE "_folders_v_rels" ADD COLUMN "agents_id" integer;
  ALTER TABLE "tags_rels" ADD COLUMN "agents_id" integer;
  ALTER TABLE "_tags_v_rels" ADD COLUMN "agents_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "agents_id" integer;
  ALTER TABLE "payload_preferences_rels" ADD COLUMN "agents_id" integer;
  ALTER TABLE "payload_llm_instructions_rels" ADD COLUMN "agents_id" integer;
  ALTER TABLE "agents_rels" ADD CONSTRAINT "agents_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "agents_rels" ADD CONSTRAINT "agents_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "agents_rels" ADD CONSTRAINT "agents_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  CREATE UNIQUE INDEX "agents_name_idx" ON "agents" USING btree ("name");
  CREATE INDEX "agents_updated_at_idx" ON "agents" USING btree ("updated_at");
  CREATE INDEX "agents_created_at_idx" ON "agents" USING btree ("created_at");
  CREATE INDEX "agents_api_key_index_idx" ON "agents" USING btree ("api_key_index");
  CREATE INDEX "agents_rels_order_idx" ON "agents_rels" USING btree ("order");
  CREATE INDEX "agents_rels_parent_idx" ON "agents_rels" USING btree ("parent_id");
  CREATE INDEX "agents_rels_path_idx" ON "agents_rels" USING btree ("path");
  CREATE INDEX "agents_rels_users_id_idx" ON "agents_rels" USING btree ("users_id");
  CREATE INDEX "agents_rels_agents_id_idx" ON "agents_rels" USING btree ("agents_id");
  ALTER TABLE "users_rels" ADD CONSTRAINT "users_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "media_rels" ADD CONSTRAINT "media_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_media_v_rels" ADD CONSTRAINT "_media_v_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "private_media_rels" ADD CONSTRAINT "private_media_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_private_media_v_rels" ADD CONSTRAINT "_private_media_v_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "folders_rels" ADD CONSTRAINT "folders_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_folders_v_rels" ADD CONSTRAINT "_folders_v_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "tags_rels" ADD CONSTRAINT "tags_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_tags_v_rels" ADD CONSTRAINT "_tags_v_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_preferences_rels" ADD CONSTRAINT "payload_preferences_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_llm_instructions_rels" ADD CONSTRAINT "payload_llm_instructions_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "users_rels_agents_id_idx" ON "users_rels" USING btree ("agents_id");
  CREATE INDEX "media_rels_agents_id_idx" ON "media_rels" USING btree ("agents_id");
  CREATE INDEX "_media_v_rels_agents_id_idx" ON "_media_v_rels" USING btree ("agents_id");
  CREATE INDEX "private_media_rels_agents_id_idx" ON "private_media_rels" USING btree ("agents_id");
  CREATE INDEX "_private_media_v_rels_agents_id_idx" ON "_private_media_v_rels" USING btree ("agents_id");
  CREATE INDEX "folders_rels_agents_id_idx" ON "folders_rels" USING btree ("agents_id");
  CREATE INDEX "_folders_v_rels_agents_id_idx" ON "_folders_v_rels" USING btree ("agents_id");
  CREATE INDEX "tags_rels_agents_id_idx" ON "tags_rels" USING btree ("agents_id");
  CREATE INDEX "_tags_v_rels_agents_id_idx" ON "_tags_v_rels" USING btree ("agents_id");
  CREATE INDEX "payload_locked_documents_rels_agents_id_idx" ON "payload_locked_documents_rels" USING btree ("agents_id");
  CREATE INDEX "payload_preferences_rels_agents_id_idx" ON "payload_preferences_rels" USING btree ("agents_id");
  CREATE INDEX "payload_llm_instructions_rels_agents_id_idx" ON "payload_llm_instructions_rels" USING btree ("agents_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "users_rels" DROP CONSTRAINT "users_rels_agents_fk";
  
  ALTER TABLE "media_rels" DROP CONSTRAINT "media_rels_agents_fk";
  
  ALTER TABLE "_media_v_rels" DROP CONSTRAINT "_media_v_rels_agents_fk";
  
  ALTER TABLE "private_media_rels" DROP CONSTRAINT "private_media_rels_agents_fk";
  
  ALTER TABLE "_private_media_v_rels" DROP CONSTRAINT "_private_media_v_rels_agents_fk";
  
  ALTER TABLE "folders_rels" DROP CONSTRAINT "folders_rels_agents_fk";
  
  ALTER TABLE "_folders_v_rels" DROP CONSTRAINT "_folders_v_rels_agents_fk";
  
  ALTER TABLE "tags_rels" DROP CONSTRAINT "tags_rels_agents_fk";
  
  ALTER TABLE "_tags_v_rels" DROP CONSTRAINT "_tags_v_rels_agents_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_agents_fk";
  
  ALTER TABLE "payload_preferences_rels" DROP CONSTRAINT "payload_preferences_rels_agents_fk";
  
  ALTER TABLE "payload_llm_instructions_rels" DROP CONSTRAINT "payload_llm_instructions_rels_agents_fk";
  
  DROP INDEX "users_rels_agents_id_idx";
  DROP INDEX "media_rels_agents_id_idx";
  DROP INDEX "_media_v_rels_agents_id_idx";
  DROP INDEX "private_media_rels_agents_id_idx";
  DROP INDEX "_private_media_v_rels_agents_id_idx";
  DROP INDEX "folders_rels_agents_id_idx";
  DROP INDEX "_folders_v_rels_agents_id_idx";
  DROP INDEX "tags_rels_agents_id_idx";
  DROP INDEX "_tags_v_rels_agents_id_idx";
  DROP INDEX "payload_locked_documents_rels_agents_id_idx";
  DROP INDEX "payload_preferences_rels_agents_id_idx";
  DROP INDEX "payload_llm_instructions_rels_agents_id_idx";
  ALTER TABLE "users_rels" DROP COLUMN "agents_id";
  ALTER TABLE "media_rels" DROP COLUMN "agents_id";
  ALTER TABLE "_media_v_rels" DROP COLUMN "agents_id";
  ALTER TABLE "private_media_rels" DROP COLUMN "agents_id";
  ALTER TABLE "_private_media_v_rels" DROP COLUMN "agents_id";
  ALTER TABLE "folders_rels" DROP COLUMN "agents_id";
  ALTER TABLE "_folders_v_rels" DROP COLUMN "agents_id";
  ALTER TABLE "tags_rels" DROP COLUMN "agents_id";
  ALTER TABLE "_tags_v_rels" DROP COLUMN "agents_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "agents_id";
  ALTER TABLE "payload_preferences_rels" DROP COLUMN "agents_id";
  ALTER TABLE "payload_llm_instructions_rels" DROP COLUMN "agents_id";
  ALTER TABLE "agents" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "agents_rels" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "agents" CASCADE;
  DROP TABLE "agents_rels" CASCADE;`)
}
