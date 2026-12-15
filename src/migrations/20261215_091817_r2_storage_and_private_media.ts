import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "private_media" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"description" varchar,
  	"_h_folders_id" integer,
  	"prefix" varchar DEFAULT '',
  	"_objectkey" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"url" varchar,
  	"thumbnail_u_r_l" varchar,
  	"filename" varchar,
  	"mime_type" varchar,
  	"filesize" numeric,
  	"width" numeric,
  	"height" numeric,
  	"_stored" boolean,
  	"_transforms" jsonb,
  	"original_filename" varchar,
  	"original_url" varchar,
  	"original_mime_type" varchar,
  	"original_filesize" numeric,
  	"original_width" numeric,
  	"original_height" numeric,
  	"original_prefix" varchar,
  	"original__objectkey" varchar,
  	"original__stored" boolean
  );
  
  CREATE TABLE "private_media_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"tags_id" integer,
  	"users_id" integer
  );
  
  CREATE TABLE "_private_media_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"parent_id" integer,
  	"version_description" varchar,
  	"version__h_folders_id" integer,
  	"version_prefix" varchar DEFAULT '',
  	"version__objectkey" varchar,
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"version_url" varchar,
  	"version_thumbnail_u_r_l" varchar,
  	"version_filename" varchar,
  	"version_mime_type" varchar,
  	"version_filesize" numeric,
  	"version_width" numeric,
  	"version_height" numeric,
  	"version__stored" boolean,
  	"version__transforms" jsonb,
  	"version_original_filename" varchar,
  	"version_original_url" varchar,
  	"version_original_mime_type" varchar,
  	"version_original_filesize" numeric,
  	"version_original_width" numeric,
  	"version_original_height" numeric,
  	"version_original_prefix" varchar,
  	"version_original__objectkey" varchar,
  	"version_original__stored" boolean,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "_private_media_v_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"tags_id" integer,
  	"users_id" integer
  );
  
  ALTER TABLE "media" ADD COLUMN "prefix" varchar DEFAULT '';
  ALTER TABLE "media" ADD COLUMN "_objectkey" varchar;
  ALTER TABLE "media" ADD COLUMN "variants_thumbnail_url" varchar;
  ALTER TABLE "media" ADD COLUMN "variants_thumbnail_width" numeric;
  ALTER TABLE "media" ADD COLUMN "variants_thumbnail_height" numeric;
  ALTER TABLE "media" ADD COLUMN "variants_thumbnail_mime_type" varchar;
  ALTER TABLE "media" ADD COLUMN "variants_thumbnail_filesize" numeric;
  ALTER TABLE "media" ADD COLUMN "variants_thumbnail_filename" varchar;
  ALTER TABLE "media" ADD COLUMN "variants_thumbnail_prefix" varchar;
  ALTER TABLE "media" ADD COLUMN "variants_thumbnail__objectkey" varchar;
  ALTER TABLE "media" ADD COLUMN "variants_thumbnail__stored" boolean;
  ALTER TABLE "media" ADD COLUMN "variants_card_url" varchar;
  ALTER TABLE "media" ADD COLUMN "variants_card_width" numeric;
  ALTER TABLE "media" ADD COLUMN "variants_card_height" numeric;
  ALTER TABLE "media" ADD COLUMN "variants_card_mime_type" varchar;
  ALTER TABLE "media" ADD COLUMN "variants_card_filesize" numeric;
  ALTER TABLE "media" ADD COLUMN "variants_card_filename" varchar;
  ALTER TABLE "media" ADD COLUMN "variants_card_prefix" varchar;
  ALTER TABLE "media" ADD COLUMN "variants_card__objectkey" varchar;
  ALTER TABLE "media" ADD COLUMN "variants_card__stored" boolean;
  ALTER TABLE "media" ADD COLUMN "variants_hero_url" varchar;
  ALTER TABLE "media" ADD COLUMN "variants_hero_width" numeric;
  ALTER TABLE "media" ADD COLUMN "variants_hero_height" numeric;
  ALTER TABLE "media" ADD COLUMN "variants_hero_mime_type" varchar;
  ALTER TABLE "media" ADD COLUMN "variants_hero_filesize" numeric;
  ALTER TABLE "media" ADD COLUMN "variants_hero_filename" varchar;
  ALTER TABLE "media" ADD COLUMN "variants_hero_prefix" varchar;
  ALTER TABLE "media" ADD COLUMN "variants_hero__objectkey" varchar;
  ALTER TABLE "media" ADD COLUMN "variants_hero__stored" boolean;
  ALTER TABLE "_media_v" ADD COLUMN "version_prefix" varchar DEFAULT '';
  ALTER TABLE "_media_v" ADD COLUMN "version__objectkey" varchar;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_thumbnail_url" varchar;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_thumbnail_width" numeric;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_thumbnail_height" numeric;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_thumbnail_mime_type" varchar;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_thumbnail_filesize" numeric;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_thumbnail_filename" varchar;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_thumbnail_prefix" varchar;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_thumbnail__objectkey" varchar;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_thumbnail__stored" boolean;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_card_url" varchar;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_card_width" numeric;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_card_height" numeric;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_card_mime_type" varchar;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_card_filesize" numeric;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_card_filename" varchar;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_card_prefix" varchar;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_card__objectkey" varchar;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_card__stored" boolean;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_hero_url" varchar;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_hero_width" numeric;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_hero_height" numeric;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_hero_mime_type" varchar;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_hero_filesize" numeric;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_hero_filename" varchar;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_hero_prefix" varchar;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_hero__objectkey" varchar;
  ALTER TABLE "_media_v" ADD COLUMN "version_variants_hero__stored" boolean;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "private_media_id" integer;
  ALTER TABLE "private_media" ADD CONSTRAINT "private_media__h_folders_id_folders_id_fk" FOREIGN KEY ("_h_folders_id") REFERENCES "public"."folders"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "private_media_rels" ADD CONSTRAINT "private_media_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."private_media"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "private_media_rels" ADD CONSTRAINT "private_media_rels_tags_fk" FOREIGN KEY ("tags_id") REFERENCES "public"."tags"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "private_media_rels" ADD CONSTRAINT "private_media_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_private_media_v" ADD CONSTRAINT "_private_media_v_parent_id_private_media_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."private_media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_private_media_v" ADD CONSTRAINT "_private_media_v_version__h_folders_id_folders_id_fk" FOREIGN KEY ("version__h_folders_id") REFERENCES "public"."folders"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_private_media_v_rels" ADD CONSTRAINT "_private_media_v_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_private_media_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_private_media_v_rels" ADD CONSTRAINT "_private_media_v_rels_tags_fk" FOREIGN KEY ("tags_id") REFERENCES "public"."tags"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_private_media_v_rels" ADD CONSTRAINT "_private_media_v_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "private_media__h_folders_idx" ON "private_media" USING btree ("_h_folders_id");
  CREATE INDEX "private_media_updated_at_idx" ON "private_media" USING btree ("updated_at");
  CREATE INDEX "private_media_created_at_idx" ON "private_media" USING btree ("created_at");
  CREATE UNIQUE INDEX "private_media_filename_idx" ON "private_media" USING btree ("filename");
  CREATE INDEX "private_media_original_original_filename_idx" ON "private_media" USING btree ("original_filename");
  CREATE INDEX "private_media_rels_order_idx" ON "private_media_rels" USING btree ("order");
  CREATE INDEX "private_media_rels_parent_idx" ON "private_media_rels" USING btree ("parent_id");
  CREATE INDEX "private_media_rels_path_idx" ON "private_media_rels" USING btree ("path");
  CREATE INDEX "private_media_rels_tags_id_idx" ON "private_media_rels" USING btree ("tags_id");
  CREATE INDEX "private_media_rels_users_id_idx" ON "private_media_rels" USING btree ("users_id");
  CREATE INDEX "_private_media_v_parent_idx" ON "_private_media_v" USING btree ("parent_id");
  CREATE INDEX "_private_media_v_version_version__h_folders_idx" ON "_private_media_v" USING btree ("version__h_folders_id");
  CREATE INDEX "_private_media_v_version_version_updated_at_idx" ON "_private_media_v" USING btree ("version_updated_at");
  CREATE INDEX "_private_media_v_version_version_created_at_idx" ON "_private_media_v" USING btree ("version_created_at");
  CREATE INDEX "_private_media_v_version_version_filename_idx" ON "_private_media_v" USING btree ("version_filename");
  CREATE INDEX "_private_media_v_version_original_version_original_filen_idx" ON "_private_media_v" USING btree ("version_original_filename");
  CREATE INDEX "_private_media_v_created_at_idx" ON "_private_media_v" USING btree ("created_at");
  CREATE INDEX "_private_media_v_updated_at_idx" ON "_private_media_v" USING btree ("updated_at");
  CREATE INDEX "_private_media_v_rels_order_idx" ON "_private_media_v_rels" USING btree ("order");
  CREATE INDEX "_private_media_v_rels_parent_idx" ON "_private_media_v_rels" USING btree ("parent_id");
  CREATE INDEX "_private_media_v_rels_path_idx" ON "_private_media_v_rels" USING btree ("path");
  CREATE INDEX "_private_media_v_rels_tags_id_idx" ON "_private_media_v_rels" USING btree ("tags_id");
  CREATE INDEX "_private_media_v_rels_users_id_idx" ON "_private_media_v_rels" USING btree ("users_id");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_private_media_fk" FOREIGN KEY ("private_media_id") REFERENCES "public"."private_media"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "media_variants_thumbnail_variants_thumbnail_filename_idx" ON "media" USING btree ("variants_thumbnail_filename");
  CREATE INDEX "media_variants_card_variants_card_filename_idx" ON "media" USING btree ("variants_card_filename");
  CREATE INDEX "media_variants_hero_variants_hero_filename_idx" ON "media" USING btree ("variants_hero_filename");
  CREATE INDEX "_media_v_version_variants_thumbnail_version_variants_thu_idx" ON "_media_v" USING btree ("version_variants_thumbnail_filename");
  CREATE INDEX "_media_v_version_variants_card_version_variants_card_fil_idx" ON "_media_v" USING btree ("version_variants_card_filename");
  CREATE INDEX "_media_v_version_variants_hero_version_variants_hero_fil_idx" ON "_media_v" USING btree ("version_variants_hero_filename");
  CREATE INDEX "payload_locked_documents_rels_private_media_id_idx" ON "payload_locked_documents_rels" USING btree ("private_media_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_private_media_fk";
  ALTER TABLE "private_media" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "private_media_rels" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "_private_media_v" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "_private_media_v_rels" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "private_media" CASCADE;
  DROP TABLE "private_media_rels" CASCADE;
  DROP TABLE "_private_media_v" CASCADE;
  DROP TABLE "_private_media_v_rels" CASCADE;
  DROP INDEX "media_variants_thumbnail_variants_thumbnail_filename_idx";
  DROP INDEX "media_variants_card_variants_card_filename_idx";
  DROP INDEX "media_variants_hero_variants_hero_filename_idx";
  DROP INDEX "_media_v_version_variants_thumbnail_version_variants_thu_idx";
  DROP INDEX "_media_v_version_variants_card_version_variants_card_fil_idx";
  DROP INDEX "_media_v_version_variants_hero_version_variants_hero_fil_idx";
  DROP INDEX "payload_locked_documents_rels_private_media_id_idx";
  ALTER TABLE "media" DROP COLUMN "prefix";
  ALTER TABLE "media" DROP COLUMN "_objectkey";
  ALTER TABLE "media" DROP COLUMN "variants_thumbnail_url";
  ALTER TABLE "media" DROP COLUMN "variants_thumbnail_width";
  ALTER TABLE "media" DROP COLUMN "variants_thumbnail_height";
  ALTER TABLE "media" DROP COLUMN "variants_thumbnail_mime_type";
  ALTER TABLE "media" DROP COLUMN "variants_thumbnail_filesize";
  ALTER TABLE "media" DROP COLUMN "variants_thumbnail_filename";
  ALTER TABLE "media" DROP COLUMN "variants_thumbnail_prefix";
  ALTER TABLE "media" DROP COLUMN "variants_thumbnail__objectkey";
  ALTER TABLE "media" DROP COLUMN "variants_thumbnail__stored";
  ALTER TABLE "media" DROP COLUMN "variants_card_url";
  ALTER TABLE "media" DROP COLUMN "variants_card_width";
  ALTER TABLE "media" DROP COLUMN "variants_card_height";
  ALTER TABLE "media" DROP COLUMN "variants_card_mime_type";
  ALTER TABLE "media" DROP COLUMN "variants_card_filesize";
  ALTER TABLE "media" DROP COLUMN "variants_card_filename";
  ALTER TABLE "media" DROP COLUMN "variants_card_prefix";
  ALTER TABLE "media" DROP COLUMN "variants_card__objectkey";
  ALTER TABLE "media" DROP COLUMN "variants_card__stored";
  ALTER TABLE "media" DROP COLUMN "variants_hero_url";
  ALTER TABLE "media" DROP COLUMN "variants_hero_width";
  ALTER TABLE "media" DROP COLUMN "variants_hero_height";
  ALTER TABLE "media" DROP COLUMN "variants_hero_mime_type";
  ALTER TABLE "media" DROP COLUMN "variants_hero_filesize";
  ALTER TABLE "media" DROP COLUMN "variants_hero_filename";
  ALTER TABLE "media" DROP COLUMN "variants_hero_prefix";
  ALTER TABLE "media" DROP COLUMN "variants_hero__objectkey";
  ALTER TABLE "media" DROP COLUMN "variants_hero__stored";
  ALTER TABLE "_media_v" DROP COLUMN "version_prefix";
  ALTER TABLE "_media_v" DROP COLUMN "version__objectkey";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_thumbnail_url";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_thumbnail_width";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_thumbnail_height";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_thumbnail_mime_type";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_thumbnail_filesize";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_thumbnail_filename";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_thumbnail_prefix";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_thumbnail__objectkey";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_thumbnail__stored";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_card_url";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_card_width";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_card_height";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_card_mime_type";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_card_filesize";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_card_filename";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_card_prefix";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_card__objectkey";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_card__stored";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_hero_url";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_hero_width";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_hero_height";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_hero_mime_type";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_hero_filesize";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_hero_filename";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_hero_prefix";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_hero__objectkey";
  ALTER TABLE "_media_v" DROP COLUMN "version_variants_hero__stored";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "private_media_id";`)
}
