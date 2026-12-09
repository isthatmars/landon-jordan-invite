-- Unpublished booth drafts (AI + throwback) carry an explicit purge time (~24h default).
ALTER TABLE public.booth_photos
  ADD COLUMN IF NOT EXISTS draft_expires_at timestamptz;

CREATE INDEX IF NOT EXISTS booth_photos_draft_expires_at_idx
  ON public.booth_photos (draft_expires_at)
  WHERE draft_expires_at IS NOT NULL;