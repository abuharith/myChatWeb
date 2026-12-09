-- Accent-insensitive message search.
--
-- The stored vector used the raw body, so "cafe" could never match "café".
-- unaccent() folds Latin diacritics, so both the stored body and the query pass
-- through it. Other scripts (Arabic, Cyrillic) are left as they are.
--
-- The search vector is a plain column filled by a trigger, not an index
-- expression, so the text search dictionary only matters at write time.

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

-- Rebuild the existing rows once. The trigger listens for body/encrypted
-- changes, so this update reaches it without touching either column.
UPDATE "messages"
SET "body" = "body";
