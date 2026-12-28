# Search accent backfill: pre-merge runbook

Applies to staging first, then production, before `feat/message-search-windowed` merges.

Why: migration `20260101000500_search_unaccent` ends with
`UPDATE "messages" SET "body" = "body"`. Postgres writes a new row version for
every message, and the trigger recomputes every vector. This runbook does the
same work by hand, but only on rows whose folded vector really differs. Then it
marks both migrations as applied, so `migrate deploy` never runs the full rewrite.

The migration files do not change.

## Before you start

- The branch is not merged.
- You have a client that can run one transaction (`psql` below). The role must
  own the schema or be a superuser, because `CREATE EXTENSION unaccent` needs it.
- Take a database snapshot or backup.
- Do the whole runbook on staging first. Run the same steps on production only
  after staging passes every check.

## 1. Confirm both migrations are not applied

```bash
export DATABASE_URL='postgresql://…'
psql "$DATABASE_URL" -c "
  SELECT migration_name, finished_at, rolled_back_at
  FROM _prisma_migrations
  WHERE migration_name IN (
    '20260101000500_search_unaccent',
    '20260101000600_search_backfill_narrow'
  );"
```

If either row has `finished_at` set, stop. That database already ran the
migration, and Prisma will not run it again. Nothing to do.

Also note the table size:

```bash
psql "$DATABASE_URL" -c 'SELECT count(*) FROM "messages";'
```

## 2. Run the DDL and the narrow backfill in one transaction

`00500`'s text without its `UPDATE`, then `00600`'s `UPDATE` exactly as written.
`ON_ERROR_STOP=1` plus the single transaction means a failure leaves the
database unchanged.

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
SET LOCAL lock_timeout = '5s';

-- from 20260101000500_search_unaccent
CREATE EXTENSION IF NOT EXISTS unaccent;

CREATE OR REPLACE FUNCTION voidlink_messages_search_vector()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW."searchVector" := CASE
    WHEN NEW."encrypted" THEN NULL
    ELSE setweight(
      to_tsvector('simple', unaccent('public.unaccent', coalesce(NEW."body", ''))),
      'A'
    )
  END;
  RETURN NEW;
END;
$$;

-- from 20260101000600_search_backfill_narrow
UPDATE "messages"
SET "searchVector" = setweight(
  to_tsvector('simple', unaccent('public.unaccent', coalesce("body", ''))),
  'A'
)
WHERE "encrypted" = false
  AND "searchVector" IS DISTINCT FROM setweight(
    to_tsvector('simple', unaccent('public.unaccent', coalesce("body", ''))),
    'A'
  );

COMMIT;
SQL
```

Do not run the `UPDATE "messages" SET "body" = "body"` line.

## 3. Mark both migrations as applied

```bash
cd apps/server
npx prisma migrate resolve --config ../../prisma.config.ts --applied 20260101000500_search_unaccent
npx prisma migrate resolve --config ../../prisma.config.ts --applied 20260101000600_search_backfill_narrow
```

## 4. Checks

```bash
npx prisma migrate deploy --config ../../prisma.config.ts    # must print "No pending migrations to apply."
npx prisma migrate status --config ../../prisma.config.ts    # must print "Database schema is up to date!"
```

Then run these queries. Every result must match the comment.

```sql
-- No unencrypted row is left with a stale vector. Expect 0.
SELECT count(*) AS stale
FROM "messages"
WHERE "encrypted" = false
  AND "searchVector" IS DISTINCT FROM setweight(
    to_tsvector('simple', unaccent('public.unaccent', coalesce("body", ''))),
    'A'
  );

-- The trigger exists and is enabled. Expect one row with tgenabled = 'O'.
SELECT tgname, tgenabled
FROM pg_trigger
WHERE tgrelid = '"messages"'::regclass
  AND tgname = 'messages_search_vector_trg';

-- The stored function folds accents. prosrc must contain "unaccent".
SELECT prosrc FROM pg_proc WHERE proname = 'voidlink_messages_search_vector';

-- Sanity check of the same folding the trigger does. Expect 'cafe':1A.
SELECT setweight(to_tsvector('simple', unaccent('public.unaccent', 'café')), 'A');
```

### Write test

Staging: send a message that contains `café`, then read its vector:

```sql
SELECT "searchVector"::text
FROM "messages"
WHERE "body" LIKE '%café%'
ORDER BY "seq" DESC
LIMIT 1;
```

The vector must show `'cafe'`, not `'café'`.

Production: send one message with `café` in a test account, then search for
`cafe` in the app. The message must appear, and its snippet must bold the
accented word. Delete the test message afterwards.

## If something goes wrong

- The transaction failed: nothing changed. Fix the error and run step 2 again.
- A check after step 3 fails: undo the two marks, then repeat from step 2.

  ```bash
  npx prisma migrate resolve --config ../../prisma.config.ts --rolled-back 20260101000600_search_backfill_narrow
  npx prisma migrate resolve --config ../../prisma.config.ts --rolled-back 20260101000500_search_unaccent
  ```

  Step 2 is safe to repeat: `CREATE EXTENSION IF NOT EXISTS` and
  `CREATE OR REPLACE FUNCTION` change nothing when they already ran, and the
  `UPDATE` only touches rows that still differ.

- Never edit or delete a migration file to fix this. A changed file gives a
  different checksum and Prisma reports drift on every database that applied it.

## Why not a migration that runs before 00500

A later migration cannot stop `00500`; it runs after it. A migration whose name
sorts before `00500` could drop the trigger, but that saves only the vector
recompute, not the row rewrite, and a failed run would leave the trigger off.
