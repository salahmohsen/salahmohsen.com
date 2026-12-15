import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."_locales" ADD VALUE IF NOT EXISTS 'ar';
  CREATE TABLE "media_locales" (
  	"alt" varchar NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_media_v_locales" (
  	"version_alt" varchar NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  ALTER TABLE "media_locales" ADD CONSTRAINT "media_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_media_v_locales" ADD CONSTRAINT "_media_v_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_media_v"("id") ON DELETE cascade ON UPDATE no action;
  CREATE UNIQUE INDEX "media_locales_parent_id_locale_unique" ON "media_locales" USING btree ("_parent_id","_locale");
  CREATE UNIQUE INDEX "_media_v_locales_parent_id_locale_unique" ON "_media_v_locales" USING btree ("_parent_id","_locale");
  INSERT INTO "media_locales" ("alt", "_locale", "_parent_id") SELECT "alt", 'en', "id" FROM "media";
  INSERT INTO "_media_v_locales" ("version_alt", "_locale", "_parent_id") SELECT "version_alt", 'en', "id" FROM "_media_v";
  ALTER TABLE "media" DROP COLUMN "alt";
  ALTER TABLE "_media_v" DROP COLUMN "version_alt";`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "media" ADD COLUMN "alt" varchar;
  ALTER TABLE "_media_v" ADD COLUMN "version_alt" varchar;
  UPDATE "media" SET "alt" = COALESCE((SELECT "alt" FROM "media_locales" WHERE "_parent_id" = "media"."id" AND "_locale" = 'en'), '');
  UPDATE "_media_v" SET "version_alt" = COALESCE((SELECT "version_alt" FROM "_media_v_locales" WHERE "_parent_id" = "_media_v"."id" AND "_locale" = 'en'), '');
  ALTER TABLE "media" ALTER COLUMN "alt" SET NOT NULL;
  ALTER TABLE "_media_v" ALTER COLUMN "version_alt" SET NOT NULL;
  DROP TABLE "media_locales" CASCADE;
  DROP TABLE "_media_v_locales" CASCADE;
  DROP TYPE "public"."_locales";
  CREATE TYPE "public"."_locales" AS ENUM('en');`)
}
