-- ============================================================
-- 044_remove_subscriptions.sql
--
-- Removes all SaaS subscription, billing, and usage-limit
-- database objects introduced in 039, 040, and 041:
--   1. Drops subscription expiration helper & status index.
--   2. Drops usage-counter triggers & account_broadcast_usage table
--      (reduces write overhead on contacts, profiles, flows, broadcasts).
--   3. Updates handle_new_user() to create accounts without subscription
--      or trial columns.
--   4. Drops subscription & usage counter columns from accounts.
-- ============================================================

-- 1. Drop subscription helper & index
DROP FUNCTION IF EXISTS public.expire_subscriptions();
DROP INDEX IF EXISTS public.idx_accounts_subscription_status;

-- 2. Drop usage-metric triggers, functions, and broadcast usage table
DROP TRIGGER IF EXISTS trigger_update_users_count ON public.profiles;
DROP FUNCTION IF EXISTS public.update_users_count();

DROP TRIGGER IF EXISTS trigger_update_whatsapp_numbers_count ON public.whatsapp_config;
DROP FUNCTION IF EXISTS public.update_whatsapp_numbers_count();

DROP TRIGGER IF EXISTS trigger_update_contacts_count ON public.contacts;
DROP FUNCTION IF EXISTS public.update_contacts_count();

DROP TRIGGER IF EXISTS trigger_update_chatbot_flows_count ON public.flows;
DROP FUNCTION IF EXISTS public.update_chatbot_flows_count();

DROP TRIGGER IF EXISTS trigger_update_broadcast_usage ON public.broadcast_recipients;
DROP FUNCTION IF EXISTS public.update_broadcast_usage();

DROP TABLE IF EXISTS public.account_broadcast_usage;

-- 3. Update handle_new_user() without subscription columns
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

  INSERT INTO public.accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_full_name, ''), NEW.email, 'My account'),
    NEW.id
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

-- 4. Drop subscription & usage-counter columns from accounts
ALTER TABLE public.accounts
  DROP COLUMN IF EXISTS subscription_status,
  DROP COLUMN IF EXISTS subscription_plan,
  DROP COLUMN IF EXISTS subscription_start_at,
  DROP COLUMN IF EXISTS subscription_end_at,
  DROP COLUMN IF EXISTS subscription_source,
  DROP COLUMN IF EXISTS subscription_notes,
  DROP COLUMN IF EXISTS trial_ends_at,
  DROP COLUMN IF EXISTS grace_period_days,
  DROP COLUMN IF EXISTS grace_ends_at,
  DROP COLUMN IF EXISTS cancelled_at,
  DROP COLUMN IF EXISTS data_retention_until,
  DROP COLUMN IF EXISTS users_count,
  DROP COLUMN IF EXISTS whatsapp_numbers_count,
  DROP COLUMN IF EXISTS contacts_count,
  DROP COLUMN IF EXISTS chatbot_flows_count;
