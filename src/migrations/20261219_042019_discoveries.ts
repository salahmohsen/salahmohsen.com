import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_discoveries_status" AS ENUM('suggested', 'kept', 'dismissed');
  CREATE TABLE "discoveries" (
    "id" serial PRIMARY KEY NOT NULL,
    "revision" varchar NOT NULL,
    "identity" varchar NOT NULL,
    "status" "enum_discoveries_status" NOT NULL,
    "proposal" jsonb NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "discoveries_rels" (
    "id" serial PRIMARY KEY NOT NULL,
    "order" integer,
    "parent_id" integer NOT NULL,
    "path" varchar NOT NULL,
    "users_id" integer,
    "agents_id" integer
  );

  ALTER TABLE "agents" ADD COLUMN "scoped_reader" boolean DEFAULT false;
  ALTER TABLE "agents" ADD COLUMN "invitation" jsonb;
  ALTER TABLE "discoveries_rels" ADD CONSTRAINT "discoveries_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."discoveries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "discoveries_rels" ADD CONSTRAINT "discoveries_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "discoveries_rels" ADD CONSTRAINT "discoveries_rels_agents_fk" FOREIGN KEY ("agents_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;
  CREATE UNIQUE INDEX "discoveries_revision_idx" ON "discoveries" USING btree ("revision");
  CREATE UNIQUE INDEX "discoveries_identity_idx" ON "discoveries" USING btree ("identity");
  CREATE INDEX "discoveries_updated_at_idx" ON "discoveries" USING btree ("updated_at");
  CREATE INDEX "discoveries_created_at_idx" ON "discoveries" USING btree ("created_at");
  CREATE INDEX "discoveries_rels_order_idx" ON "discoveries_rels" USING btree ("order");
  CREATE INDEX "discoveries_rels_parent_idx" ON "discoveries_rels" USING btree ("parent_id");
  CREATE INDEX "discoveries_rels_path_idx" ON "discoveries_rels" USING btree ("path");
  CREATE INDEX "discoveries_rels_users_id_idx" ON "discoveries_rels" USING btree ("users_id");
  CREATE INDEX "discoveries_rels_agents_id_idx" ON "discoveries_rels" USING btree ("agents_id");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DO $$ BEGIN
     IF EXISTS (SELECT FROM agents WHERE scoped_reader) OR EXISTS (SELECT FROM discoveries) THEN
       RAISE EXCEPTION 'Remove scoped credentials and reconcile discoveries before rollback';
     END IF;
   END $$;
   DROP TABLE "discoveries" CASCADE;
  DROP TABLE "discoveries_rels" CASCADE;
  ALTER TABLE "agents" DROP COLUMN "scoped_reader";
  ALTER TABLE "agents" DROP COLUMN "invitation";
  DROP TYPE "public"."enum_discoveries_status";`)
}
