-- Shop-route sequence number for parties (client requirement,
-- 28 Dec 2026). OPTIONAL / FUTURE: the app currently stores route
-- sequence device-locally (localStorage) and does NOT read or write
-- this column, so nothing breaks if this migration is never run.
-- Running it only prepares the schema for a future cross-device
-- sequence sync; a code change would still be needed to use it.
ALTER TABLE public.parties
  ADD COLUMN IF NOT EXISTS sort_order INTEGER;
