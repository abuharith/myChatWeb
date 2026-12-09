-- Rebuild the stored search vectors after accent folding.
--
-- The previous migration rewrote every message body to fire the trigger, which
-- wrote every row. This update only writes a row when its folded vector would
-- differ, so an already-correct table is left alone.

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
