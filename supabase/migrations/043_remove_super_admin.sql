-- ============================================================
-- 043_remove_super_admin.sql
--
-- Removes all Super Admin database artifacts:
--   1. Restores standard tenant-only RLS policies on `accounts`.
--   2. Drops `is_super_admin()` helper and `admin_access_log` table.
--   3. Updates `handle_new_user()` so signups never grant super admin.
--   4. Drops `profiles.is_super_admin` column.
-- ============================================================

-- 1. Restore strict tenant-only RLS on accounts
DROP POLICY IF EXISTS accounts_select ON public.accounts;
CREATE POLICY accounts_select ON public.accounts FOR SELECT
  USING (is_account_member(id));

DROP POLICY IF EXISTS accounts_update ON public.accounts;
CREATE POLICY accounts_update ON public.accounts FOR UPDATE
  USING (is_account_member(id, 'admin'))
  WITH CHECK (is_account_member(id, 'admin'));

-- 2. Drop super-admin helper and audit table
DROP FUNCTION IF EXISTS public.is_super_admin();
DROP TABLE IF EXISTS public.admin_access_log;

-- 3. Replace handle_new_user() without super-admin logic
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name  TEXT;
  v_account_id UUID;
BEGIN
  v_full_name := COALESCE(NEW.raw_user_meta_data->>'full_name', '');

  INSERT INTO public.accounts (
    name,
    owner_user_id,
    subscription_status,
    subscription_plan,
    trial_ends_at
  )
  VALUES (
    COALESCE(NULLIF(v_full_name, ''), NEW.email, 'My account'),
    NEW.id,
    'trial',
    'basic',
    NOW() + INTERVAL '7 days'
  )
  RETURNING id INTO v_account_id;

  INSERT INTO public.profiles (user_id, full_name, email, account_id, account_role)
  VALUES (NEW.id, v_full_name, NEW.email, v_account_id, 'owner');

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to bootstrap account/profile for user %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.handle_new_user() OWNER TO postgres;

-- 4. Drop profiles.is_super_admin column
ALTER TABLE public.profiles
  DROP COLUMN IF EXISTS is_super_admin;
