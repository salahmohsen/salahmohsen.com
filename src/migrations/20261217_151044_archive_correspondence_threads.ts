import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

import { contentFingerprint } from '../modules/archive/model/content-fingerprint'
import { compileCorrespondenceText } from '../modules/archive/model/correspondence'

type LegacyMessage = {
  id: number
  title: string
  kind: string
  language: string | null
  occurredAt: string | null
  datePrecision: string | null
  sourceUrl: string | null
  bodyText: string
  body: string
  sentAt: string | null
  direction: string | null
  from: number | null
  name: string | null
}

const migrateContent = async (db: MigrateUpArgs['db'], direction: 'up' | 'down') => {
  const updates = []
  for (const [table, prefix, path] of [
    ['entries', '', 'subjects'],
    ['_entries_v', 'version_', 'version.subjects'],
  ] as const) {
    const entries = sql.identifier(table)
    const messages = sql.identifier(`${table}_${prefix}correspondence_messages`)
    const relations = sql.identifier(`${table}_rels`)
    const field = (key: string) => sql.identifier(prefix + key)
    const { rows } = await db.execute<LegacyMessage>(sql`
      SELECT e.id, e.${field('title')} AS title, e.${field('kind')} AS kind,
        e.${field('language')} AS language, e.${field('occurred_at')} AS "occurredAt",
        e.${field('date_precision')} AS "datePrecision", e.${field('source_url')} AS "sourceUrl",
        e.${field('body_text')} AS "bodyText", m.body, m.sent_at AS "sentAt",
        m.direction, m.from_id AS "from", p.name
      FROM ${entries} e JOIN ${messages} m ON m._parent_id = e.id
      LEFT JOIN people p ON p.id = m.from_id
      WHERE e.${field('kind')} = 'correspondence'`)
    for (const row of rows) {
      const names = new Map([[String(row.from), row.name ?? '']])
      const transcript = compileCorrespondenceText([row], row.occurredAt, names)
      if (direction === 'down' && row.bodyText !== transcript) {
        throw new Error(
          `cannot roll back archive_correspondence_threads, ${table}(message differs)`,
        )
      }
      const bodyText = direction === 'up' ? transcript : row.body
      const fingerprint = contentFingerprint({ ...row, bodyText })
      if (!fingerprint) throw new Error('Invalid legacy correspondence content')
      updates.push(sql`UPDATE ${entries} SET ${field('body_text')} = ${bodyText},
        ${field('processing_content_fingerprint')} = ${fingerprint} WHERE id = ${row.id}`)
    }
    if (direction === 'up') {
      await db.execute(sql`
        INSERT INTO ${relations} (parent_id, path, "order", people_id)
        SELECT m._parent_id, ${path}, coalesce(max(r."order"), 0) + 1, m.from_id
        FROM ${messages} m JOIN ${entries} e ON e.id = m._parent_id
        LEFT JOIN ${relations} r ON r.parent_id = m._parent_id AND r.path = ${path}
        WHERE m.from_id IS NOT NULL AND e.${field('kind')} = 'correspondence'
        GROUP BY m._parent_id, m.from_id
        HAVING count(*) FILTER (WHERE r.people_id = m.from_id) = 0`)
    }
  }
  for (const update of updates) await db.execute(update)
}

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   DO $$
  DECLARE
    blockers text := '';
    n bigint;
  BEGIN
    LOCK TABLE "entries", "_entries_v", "entries_rels", "_entries_v_rels" IN ACCESS EXCLUSIVE MODE;
    SELECT count(*) INTO n FROM "entries_rels" WHERE "private_media_id" IS NOT NULL; IF n > 0 THEN blockers := blockers || format(' entries_rels(private_media_id)=%s', n); END IF;
    SELECT count(*) INTO n FROM "_entries_v_rels" WHERE "private_media_id" IS NOT NULL; IF n > 0 THEN blockers := blockers || format(' _entries_v_rels(private_media_id)=%s', n); END IF;
    IF blockers <> '' THEN
      RAISE EXCEPTION 'cannot apply archive_correspondence_threads, attachments still set:%. Move or remove these attachments first', blockers;
    END IF;
    SELECT count(*) INTO n FROM (
      SELECT correspondence_direction::text AS direction, kind::text AS kind, body_text FROM entries
      UNION ALL
      SELECT version_correspondence_direction::text, version_kind::text, version_body_text FROM _entries_v
    ) legacy WHERE direction = 'dialogue' OR (kind = 'correspondence' AND coalesce(body_text, '') !~ '[^[:space:]]');
    IF n > 0 THEN
      RAISE EXCEPTION 'cannot apply archive_correspondence_threads, dialogue or missing correspondence text in % entries or versions', n;
    END IF;
  END $$;`)
  await db.execute(sql`
   CREATE TYPE "public"."enum_entries_correspondence_messages_direction" AS ENUM('outbound', 'inbound');
  CREATE TYPE "public"."enum_entries_correspondence_channel" AS ENUM('email', 'whatsapp', 'telegram', 'messenger', 'other');
  CREATE TYPE "public"."enum__entries_v_version_correspondence_messages_direction" AS ENUM('outbound', 'inbound');
  CREATE TYPE "public"."enum__entries_v_version_correspondence_channel" AS ENUM('email', 'whatsapp', 'telegram', 'messenger', 'other');
  CREATE TABLE "entries_correspondence_messages" (
    "_order" integer NOT NULL,
    "_parent_id" integer NOT NULL,
    "id" serial PRIMARY KEY NOT NULL,
    "direction" "enum_entries_correspondence_messages_direction",
    "sent_at" timestamp(3) with time zone,
    "from_id" integer,
    "body" varchar,
    "external_id" varchar,
    "_uuid" varchar
  );

  CREATE TABLE "_entries_v_version_correspondence_messages" (
    "_order" integer NOT NULL,
    "_parent_id" integer NOT NULL,
    "id" serial PRIMARY KEY NOT NULL,
    "direction" "enum__entries_v_version_correspondence_messages_direction",
    "sent_at" timestamp(3) with time zone,
    "from_id" integer,
    "body" varchar,
    "external_id" varchar,
    "_uuid" varchar
  );
  ALTER TABLE "entries" ALTER COLUMN "body" DROP NOT NULL;
  ALTER TABLE "_entries_v" ALTER COLUMN "version_body" DROP NOT NULL;
  ALTER TABLE "entries" ADD COLUMN "correspondence_channel" "enum_entries_correspondence_channel" DEFAULT 'email';
  ALTER TABLE "_entries_v" ADD COLUMN "version_correspondence_channel" "enum__entries_v_version_correspondence_channel" DEFAULT 'email';
  ALTER TABLE "entries_correspondence_messages" ADD CONSTRAINT "entries_correspondence_messages_from_id_people_id_fk" FOREIGN KEY ("from_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "entries_correspondence_messages" ADD CONSTRAINT "entries_correspondence_messages_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_entries_v_version_correspondence_messages" ADD CONSTRAINT "_entries_v_version_correspondence_messages_from_id_people_id_fk" FOREIGN KEY ("from_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_entries_v_version_correspondence_messages" ADD CONSTRAINT "_entries_v_version_correspondence_messages_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_entries_v"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "entries_correspondence_messages_order_idx" ON "entries_correspondence_messages" USING btree ("_order");
  CREATE INDEX "entries_correspondence_messages_parent_id_idx" ON "entries_correspondence_messages" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "entries_correspondence_messages_parent_uuid_idx" ON "entries_correspondence_messages" USING btree ("_parent_id","_uuid");
  CREATE INDEX "entries_correspondence_messages_from_idx" ON "entries_correspondence_messages" USING btree ("from_id");
  CREATE INDEX "_entries_v_version_correspondence_messages_order_idx" ON "_entries_v_version_correspondence_messages" USING btree ("_order");
  CREATE INDEX "_entries_v_version_correspondence_messages_parent_id_idx" ON "_entries_v_version_correspondence_messages" USING btree ("_parent_id");
  CREATE INDEX "_entries_v_version_correspondence_messages_from_idx" ON "_entries_v_version_correspondence_messages" USING btree ("from_id");`)
  await db.execute(sql`
   UPDATE "entries" SET "correspondence_channel" = NULL WHERE "kind" <> 'correspondence';
  UPDATE "_entries_v" SET "version_correspondence_channel" = NULL WHERE "version_kind" <> 'correspondence';
  CREATE TEMPORARY TABLE "_sender_person" AS
  SELECT "key", min("person_id") AS "person_id"
  FROM (
    SELECT lower(btrim("name")) AS "key", "id" AS "person_id" FROM "people"
    UNION
    SELECT lower(btrim("value")), "_parent_id" FROM "people_aliases"
  ) forms
  WHERE "key" <> ''
  GROUP BY "key"
  HAVING count(DISTINCT "person_id") = 1;
  INSERT INTO "entries_correspondence_messages"
    ("_order", "_parent_id", "_uuid", "direction", "from_id", "sent_at", "body", "external_id")
  SELECT 1, e."id", substr(md5('entries_correspondence_messages:' || e."id"), 1, 24),
         e."correspondence_direction"::text::"enum_entries_correspondence_messages_direction",
         CASE WHEN e."correspondence_direction" = 'inbound' THEN s."person_id" END,
         e."written_at", e."body_text", e."processing_import_ref"
  FROM "entries" e
  LEFT JOIN "_sender_person" s ON s."key" = lower(btrim(e."correspondence_sender"))
  WHERE e."kind" = 'correspondence'
     OR e."correspondence_sender" IS NOT NULL OR e."correspondence_recipient" IS NOT NULL OR e."correspondence_direction" IS NOT NULL;
  INSERT INTO "_entries_v_version_correspondence_messages"
    ("_order", "_parent_id", "_uuid", "direction", "from_id", "sent_at", "body", "external_id")
  SELECT 1, v."id", substr(md5('_entries_v_version_correspondence_messages:' || v."id"), 1, 24),
         v."version_correspondence_direction"::text::"enum__entries_v_version_correspondence_messages_direction",
         CASE WHEN v."version_correspondence_direction" = 'inbound' THEN s."person_id" END,
         v."version_written_at", v."version_body_text", v."version_processing_import_ref"
  FROM "_entries_v" v
  LEFT JOIN "_sender_person" s ON s."key" = lower(btrim(v."version_correspondence_sender"))
  WHERE v."version_kind" = 'correspondence'
     OR v."version_correspondence_sender" IS NOT NULL OR v."version_correspondence_recipient" IS NOT NULL OR v."version_correspondence_direction" IS NOT NULL;
  DROP TABLE "_sender_person";`)
  await migrateContent(db, 'up')
  await db.execute(sql`
   ALTER TABLE "entries_rels" DROP CONSTRAINT "entries_rels_private_media_fk";
  ALTER TABLE "_entries_v_rels" DROP CONSTRAINT "_entries_v_rels_private_media_fk";
  DROP INDEX "entries_rels_private_media_id_idx";
  DROP INDEX "_entries_v_rels_private_media_id_idx";
  ALTER TABLE "entries" DROP COLUMN "correspondence_sender";
  ALTER TABLE "entries" DROP COLUMN "correspondence_recipient";
  ALTER TABLE "entries" DROP COLUMN "correspondence_direction";
  ALTER TABLE "entries_rels" DROP COLUMN "private_media_id";
  ALTER TABLE "_entries_v" DROP COLUMN "version_correspondence_sender";
  ALTER TABLE "_entries_v" DROP COLUMN "version_correspondence_recipient";
  ALTER TABLE "_entries_v" DROP COLUMN "version_correspondence_direction";
  ALTER TABLE "_entries_v_rels" DROP COLUMN "private_media_id";
  DROP TYPE "public"."enum_entries_correspondence_direction";
  DROP TYPE "public"."enum__entries_v_version_correspondence_direction";`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DO $$
  DECLARE
    blockers text := '';
    n bigint;
  BEGIN
    LOCK TABLE "entries", "_entries_v", "entries_rels", "_entries_v_rels", "entries_correspondence_messages", "_entries_v_version_correspondence_messages" IN ACCESS EXCLUSIVE MODE;
    SELECT count(*) INTO n FROM (SELECT "_parent_id" FROM "entries_correspondence_messages" GROUP BY 1 HAVING count(*) > 1) t; IF n > 0 THEN blockers := blockers || format(' entries(several messages)=%s', n); END IF;
    SELECT count(*) INTO n FROM (SELECT "_parent_id" FROM "_entries_v_version_correspondence_messages" GROUP BY 1 HAVING count(*) > 1) t; IF n > 0 THEN blockers := blockers || format(' _entries_v(several messages)=%s', n); END IF;
    SELECT count(*) INTO n FROM "entries" WHERE "body" IS NULL; IF n > 0 THEN blockers := blockers || format(' entries(body null)=%s', n); END IF;
    SELECT count(*) INTO n FROM "_entries_v" WHERE "version_body" IS NULL; IF n > 0 THEN blockers := blockers || format(' _entries_v(version_body null)=%s', n); END IF;
    SELECT count(*) INTO n FROM "entries" WHERE "correspondence_channel" IS NOT NULL AND "correspondence_channel" <> 'email'; IF n > 0 THEN blockers := blockers || format(' entries(channel)=%s', n); END IF;
    SELECT count(*) INTO n FROM "_entries_v" WHERE "version_correspondence_channel" IS NOT NULL AND "version_correspondence_channel" <> 'email'; IF n > 0 THEN blockers := blockers || format(' _entries_v(channel)=%s', n); END IF;
    SELECT count(*) INTO n FROM "entries_correspondence_messages" m JOIN "entries" e ON e."id" = m."_parent_id" WHERE m."sent_at" IS DISTINCT FROM e."written_at" OR (e.kind <> 'correspondence' AND m."body" IS DISTINCT FROM e."body_text") OR m."external_id" IS DISTINCT FROM e."processing_import_ref"; IF n > 0 THEN blockers := blockers || format(' entries(message differs)=%s', n); END IF;
    SELECT count(*) INTO n FROM "_entries_v_version_correspondence_messages" m JOIN "_entries_v" v ON v."id" = m."_parent_id" WHERE m."sent_at" IS DISTINCT FROM v."version_written_at" OR (v.version_kind <> 'correspondence' AND m."body" IS DISTINCT FROM v."version_body_text") OR m."external_id" IS DISTINCT FROM v."version_processing_import_ref"; IF n > 0 THEN blockers := blockers || format(' _entries_v(message differs)=%s', n); END IF;
    IF blockers <> '' THEN
      RAISE EXCEPTION 'cannot roll back archive_correspondence_threads, not representable:%. Remove or migrate listed rows before rolling back archive_correspondence_threads', blockers;
    END IF;
  END $$;`)
  await migrateContent(db, 'down')
  await db.execute(sql`
   CREATE TYPE "public"."enum_entries_correspondence_direction" AS ENUM('outbound', 'inbound', 'dialogue');
  CREATE TYPE "public"."enum__entries_v_version_correspondence_direction" AS ENUM('outbound', 'inbound', 'dialogue');
  ALTER TABLE "entries" ADD COLUMN "correspondence_sender" varchar;
  ALTER TABLE "entries" ADD COLUMN "correspondence_recipient" varchar;
  ALTER TABLE "entries" ADD COLUMN "correspondence_direction" "enum_entries_correspondence_direction";
  ALTER TABLE "entries_rels" ADD COLUMN "private_media_id" integer;
  ALTER TABLE "_entries_v" ADD COLUMN "version_correspondence_sender" varchar;
  ALTER TABLE "_entries_v" ADD COLUMN "version_correspondence_recipient" varchar;
  ALTER TABLE "_entries_v" ADD COLUMN "version_correspondence_direction" "enum__entries_v_version_correspondence_direction";
  ALTER TABLE "_entries_v_rels" ADD COLUMN "private_media_id" integer;
  ALTER TABLE "entries_rels" ADD CONSTRAINT "entries_rels_private_media_fk" FOREIGN KEY ("private_media_id") REFERENCES "public"."private_media"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_entries_v_rels" ADD CONSTRAINT "_entries_v_rels_private_media_fk" FOREIGN KEY ("private_media_id") REFERENCES "public"."private_media"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "entries_rels_private_media_id_idx" ON "entries_rels" USING btree ("private_media_id");
  CREATE INDEX "_entries_v_rels_private_media_id_idx" ON "_entries_v_rels" USING btree ("private_media_id");`)
  await db.execute(sql`
   UPDATE "entries" e SET
    "correspondence_direction" = m."direction"::text::"enum_entries_correspondence_direction",
    "correspondence_sender" = p."name",
    "correspondence_recipient" = NULL
  FROM "entries_correspondence_messages" m LEFT JOIN "people" p ON p."id" = m."from_id"
  WHERE m."_parent_id" = e."id";
  UPDATE "_entries_v" v SET
    "version_correspondence_direction" = m."direction"::text::"enum__entries_v_version_correspondence_direction",
    "version_correspondence_sender" = p."name",
    "version_correspondence_recipient" = NULL
  FROM "_entries_v_version_correspondence_messages" m LEFT JOIN "people" p ON p."id" = m."from_id"
  WHERE m."_parent_id" = v."id";`)
  await db.execute(sql`
   ALTER TABLE "entries_correspondence_messages" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "_entries_v_version_correspondence_messages" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "entries_correspondence_messages" CASCADE;
  DROP TABLE "_entries_v_version_correspondence_messages" CASCADE;
  ALTER TABLE "entries" DROP COLUMN "correspondence_channel";
  ALTER TABLE "_entries_v" DROP COLUMN "version_correspondence_channel";
  DROP TYPE "public"."enum_entries_correspondence_messages_direction";
  DROP TYPE "public"."enum_entries_correspondence_channel";
  DROP TYPE "public"."enum__entries_v_version_correspondence_messages_direction";
  DROP TYPE "public"."enum__entries_v_version_correspondence_channel";
  ALTER TABLE "entries" ALTER COLUMN "body" SET NOT NULL;
  ALTER TABLE "_entries_v" ALTER COLUMN "version_body" SET NOT NULL;`)
}
