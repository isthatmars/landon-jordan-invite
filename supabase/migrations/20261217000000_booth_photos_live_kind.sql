-- Party live QR uploads share booth_photos + Admin Photos moderation.
ALTER TABLE public.booth_photos DROP CONSTRAINT IF EXISTS booth_photos_kind_check;
ALTER TABLE public.booth_photos ADD CONSTRAINT booth_photos_kind_check
  CHECK (kind IN ('ai', 'throwback', 'live'));
