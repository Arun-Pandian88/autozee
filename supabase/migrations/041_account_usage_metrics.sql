-- ============================================================
-- 041_account_usage_metrics.sql
--
-- Performance optimization for subscription limits.
-- Adds denormalized usage counters to the `accounts` table and
-- a separate `account_broadcast_usage` table for monthly tracking.
--
-- Includes triggers to keep counters up to date and a one-time
-- backfill to populate existing data.
-- ============================================================

-- 1. Add usage columns to accounts
ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS users_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS whatsapp_numbers_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS contacts_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS chatbot_flows_count INTEGER NOT NULL DEFAULT 0;

-- 2. Create monthly broadcast usage table
CREATE TABLE IF NOT EXISTS public.account_broadcast_usage (
    account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
    usage_month DATE NOT NULL, -- e.g., '2023-10-01' (always the 1st of the month)
    message_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (account_id, usage_month)
);

-- 3. Triggers for simple counters

-- Profiles (Users)
CREATE OR REPLACE FUNCTION public.update_users_count()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        UPDATE public.accounts SET users_count = users_count + 1 WHERE id = NEW.account_id;
    ELSIF TG_OP = 'DELETE' THEN
        UPDATE public.accounts SET users_count = users_count - 1 WHERE id = OLD.account_id;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trigger_update_users_count ON public.profiles;
CREATE TRIGGER trigger_update_users_count
AFTER INSERT OR DELETE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.update_users_count();

-- WhatsApp Configs (Numbers)
CREATE OR REPLACE FUNCTION public.update_whatsapp_numbers_count()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        UPDATE public.accounts SET whatsapp_numbers_count = whatsapp_numbers_count + 1 WHERE id = NEW.account_id;
    ELSIF TG_OP = 'DELETE' THEN
        UPDATE public.accounts SET whatsapp_numbers_count = whatsapp_numbers_count - 1 WHERE id = OLD.account_id;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trigger_update_whatsapp_numbers_count ON public.whatsapp_config;
CREATE TRIGGER trigger_update_whatsapp_numbers_count
AFTER INSERT OR DELETE ON public.whatsapp_config
FOR EACH ROW EXECUTE FUNCTION public.update_whatsapp_numbers_count();

-- Contacts
CREATE OR REPLACE FUNCTION public.update_contacts_count()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        UPDATE public.accounts SET contacts_count = contacts_count + 1 WHERE id = NEW.account_id;
    ELSIF TG_OP = 'DELETE' THEN
        UPDATE public.accounts SET contacts_count = contacts_count - 1 WHERE id = OLD.account_id;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trigger_update_contacts_count ON public.contacts;
CREATE TRIGGER trigger_update_contacts_count
AFTER INSERT OR DELETE ON public.contacts
FOR EACH ROW EXECUTE FUNCTION public.update_contacts_count();

-- Flows (Chatbot Flows)
CREATE OR REPLACE FUNCTION public.update_chatbot_flows_count()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        UPDATE public.accounts SET chatbot_flows_count = chatbot_flows_count + 1 WHERE id = NEW.account_id;
    ELSIF TG_OP = 'DELETE' THEN
        UPDATE public.accounts SET chatbot_flows_count = chatbot_flows_count - 1 WHERE id = OLD.account_id;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trigger_update_chatbot_flows_count ON public.flows;
CREATE TRIGGER trigger_update_chatbot_flows_count
AFTER INSERT OR DELETE ON public.flows
FOR EACH ROW EXECUTE FUNCTION public.update_chatbot_flows_count();

-- 4. Trigger for broadcast usage (Upsert into account_broadcast_usage)
CREATE OR REPLACE FUNCTION public.update_broadcast_usage()
RETURNS TRIGGER AS $$
DECLARE
    v_account_id UUID;
    v_usage_month DATE;
    v_status_changed_to_valid BOOLEAN;
BEGIN
    -- Only act if the status is one of the countable ones
    -- and we have a sent_at date
    IF NEW.status IN ('sent', 'delivered', 'read', 'replied') AND NEW.sent_at IS NOT NULL THEN
        -- Determine if it just transitioned to a countable state
        v_status_changed_to_valid := FALSE;
        IF TG_OP = 'INSERT' THEN
            v_status_changed_to_valid := TRUE;
        ELSIF TG_OP = 'UPDATE' THEN
            IF OLD.status NOT IN ('sent', 'delivered', 'read', 'replied') THEN
                v_status_changed_to_valid := TRUE;
            END IF;
        END IF;

        IF v_status_changed_to_valid THEN
            -- Get account_id from the parent broadcast
            SELECT account_id INTO v_account_id FROM public.broadcasts WHERE id = NEW.broadcast_id;
            
            IF v_account_id IS NOT NULL THEN
                v_usage_month := date_trunc('month', NEW.sent_at)::DATE;
                
                INSERT INTO public.account_broadcast_usage (account_id, usage_month, message_count)
                VALUES (v_account_id, v_usage_month, 1)
                ON CONFLICT (account_id, usage_month)
                DO UPDATE SET message_count = public.account_broadcast_usage.message_count + 1;
            END IF;
        END IF;
    END IF;

    RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trigger_update_broadcast_usage ON public.broadcast_recipients;
CREATE TRIGGER trigger_update_broadcast_usage
AFTER INSERT OR UPDATE OF status, sent_at ON public.broadcast_recipients
FOR EACH ROW EXECUTE FUNCTION public.update_broadcast_usage();

-- 5. Data Backfill (One-time)
DO $$
DECLARE
    r RECORD;
BEGIN
    -- Update users_count
    FOR r IN SELECT account_id, COUNT(*) as c FROM public.profiles GROUP BY account_id LOOP
        UPDATE public.accounts SET users_count = r.c WHERE id = r.account_id;
    END LOOP;

    -- Update whatsapp_numbers_count
    FOR r IN SELECT account_id, COUNT(*) as c FROM public.whatsapp_config GROUP BY account_id LOOP
        UPDATE public.accounts SET whatsapp_numbers_count = r.c WHERE id = r.account_id;
    END LOOP;

    -- Update contacts_count
    FOR r IN SELECT account_id, COUNT(*) as c FROM public.contacts GROUP BY account_id LOOP
        UPDATE public.accounts SET contacts_count = r.c WHERE id = r.account_id;
    END LOOP;

    -- Update chatbot_flows_count
    FOR r IN SELECT account_id, COUNT(*) as c FROM public.flows GROUP BY account_id LOOP
        UPDATE public.accounts SET chatbot_flows_count = r.c WHERE id = r.account_id;
    END LOOP;

    -- Backfill account_broadcast_usage
    INSERT INTO public.account_broadcast_usage (account_id, usage_month, message_count)
    SELECT 
        b.account_id,
        date_trunc('month', br.sent_at)::DATE as usage_month,
        COUNT(*) as message_count
    FROM public.broadcast_recipients br
    JOIN public.broadcasts b ON br.broadcast_id = b.id
    WHERE br.status IN ('sent', 'delivered', 'read', 'replied')
      AND br.sent_at IS NOT NULL
    GROUP BY b.account_id, date_trunc('month', br.sent_at)::DATE
    ON CONFLICT (account_id, usage_month) DO NOTHING;

END $$;
