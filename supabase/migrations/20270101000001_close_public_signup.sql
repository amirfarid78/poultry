-- ============================================================================
-- SECURITY FIX 2027-01-01: close public self-registration data access
-- ============================================================================
-- Problem (proven from 20261010000001 + 20261012000002):
--   * Public signup was open and email confirmation is OFF.
--   * handle_new_user() gave every uninvited signup role='cashier',
--     is_active=true by default.
--   * parties/invoices/receipts SELECT allowed ANY authenticated user;
--     ledger/expenses/day_closings SELECT included 'cashier'.
--   => Anyone registering an account could read the full business khata
--      and insert parties/invoices/receipts.
--
-- This migration (run once in Supabase SQL Editor):
--   1. current_user_role() returns NULL for inactive profiles, so every
--      existing role policy automatically denies inactive accounts.
--   2. handle_new_user(): first user -> owner (active); invited email ->
--      invited role (active); anyone else -> cashier but is_active=false
--      (pending; owner must activate in Settings > User Management).
--   3. parties/invoices/receipts SELECT tightened from "any authenticated"
--      to staff roles only. Public share-token policies are separate and
--      are NOT touched (WhatsApp receipt links keep working).
--   4. business_settings read requires an active staff profile.
--   5. Known test/demo owner accounts are deactivated (NOT deleted;
--      reversible by setting is_active=true).
--
-- Existing legitimate staff keep access unchanged. Any other unknown
-- account already registered stays active until the owner deactivates it
-- in Settings > User Management — review that list after running this.
-- ============================================================================

-- 1. Role helper: inactive profile => no role => no access anywhere.
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles
  WHERE id = auth.uid() AND is_active IS DISTINCT FROM false
$$;

-- 2. Signup bootstrap: uninvited signups are pending/inactive.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_first boolean;
  v_invited_role user_role;
BEGIN
  SELECT NOT EXISTS (SELECT 1 FROM public.profiles) INTO v_is_first;

  SELECT role INTO v_invited_role
  FROM public.user_invites
  WHERE lower(email) = lower(NEW.email)
    AND accepted_at IS NULL
  LIMIT 1;

  INSERT INTO public.profiles (id, email, full_name, role, is_active)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', NEW.email, 'Staff'),
    CASE
      WHEN v_is_first THEN 'owner'::user_role
      WHEN v_invited_role IS NOT NULL THEN v_invited_role
      ELSE 'cashier'::user_role
    END,
    -- Only the first user and owner-invited emails start active.
    (v_is_first OR v_invited_role IS NOT NULL)
  )
  ON CONFLICT (id) DO NOTHING;

  IF v_invited_role IS NOT NULL THEN
    UPDATE public.user_invites
    SET accepted_at = NOW()
    WHERE lower(email) = lower(NEW.email) AND accepted_at IS NULL;
  END IF;

  RETURN NEW;
END;
$$;

-- 3. Tighten the three "any authenticated" SELECT policies to staff roles.
DROP POLICY IF EXISTS parties_select ON public.parties;
CREATE POLICY parties_select ON public.parties FOR SELECT USING (
  public.current_user_role() IN
    ('owner','manager','accountant','cashier','order_booker','stock_keeper','auditor')
);

DROP POLICY IF EXISTS invoices_select ON public.invoices;
CREATE POLICY invoices_select ON public.invoices FOR SELECT USING (
  public.current_user_role() IN
    ('owner','manager','accountant','cashier','order_booker','stock_keeper','auditor')
);

DROP POLICY IF EXISTS receipts_select ON public.receipts;
CREATE POLICY receipts_select ON public.receipts FOR SELECT USING (
  public.current_user_role() IN
    ('owner','manager','accountant','cashier','order_booker','stock_keeper','auditor')
);

-- 4. Business settings: active staff only (was: any authenticated).
DROP POLICY IF EXISTS "business_settings_read" ON public.business_settings;
CREATE POLICY "business_settings_read"
  ON public.business_settings FOR SELECT
  TO authenticated
  USING (public.current_user_role() IS NOT NULL);

-- 5. Deactivate known test/demo accounts (reversible, nothing deleted).
UPDATE public.profiles
SET is_active = false
WHERE lower(email) IN ('demo@murghmandi.test', 'debug2.owner@murghmandi.test');

-- OPTIONAL (review first): list every account and its role/status:
--   SELECT email, role, is_active, created_at FROM public.profiles ORDER BY created_at;
-- Deactivate any account you do not recognise, e.g.:
--   UPDATE public.profiles SET is_active = false WHERE lower(email) = 'unknown@example.com';
