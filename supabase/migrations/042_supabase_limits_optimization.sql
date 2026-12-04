-- ============================================================
-- 042_supabase_limits_optimization.sql
--
-- Keeps Supabase database size, egress, CPU, and index scans well
-- within plan limits as tenant data grows:
--   1. Hot composite/partial indexes for inbox, webhooks, and unread badges.
--   2. Server-side aggregation RPCs for dashboard charts so the browser
--      receives ~7–90 summary rows instead of thousands of raw messages.
--   3. Safe log-retention cleanup RPC (service_role only) to prune old
--      logs, completed runs, and read notifications.
-- ============================================================

-- 1. Hot query indexes
CREATE INDEX IF NOT EXISTS idx_messages_conv_created
  ON public.messages(conversation_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_messages_message_id
  ON public.messages(message_id)
  WHERE message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_conversations_account_last_msg
  ON public.conversations(account_id, last_message_at DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_conversations_account_unread
  ON public.conversations(account_id)
  WHERE unread_count > 0;

CREATE INDEX IF NOT EXISTS idx_automation_logs_created
  ON public.automation_logs(created_at);

CREATE INDEX IF NOT EXISTS idx_flow_run_events_created
  ON public.flow_run_events(created_at);

CREATE INDEX IF NOT EXISTS idx_notifications_created
  ON public.notifications(created_at);

-- 2. Dashboard: conversations series aggregation (replaces full raw message scan)
CREATE OR REPLACE FUNCTION public.get_dashboard_conversations_series(
  p_days INT DEFAULT 30,
  p_tz_offset_minutes INT DEFAULT 0
)
RETURNS TABLE (
  day_key TEXT,
  incoming BIGINT,
  outgoing BIGINT
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH bounds AS (
    SELECT
      (
        date_trunc('day', NOW() - make_interval(mins => p_tz_offset_minutes))
        - make_interval(days => GREATEST(1, LEAST(p_days, 365)) - 1)
      ) + make_interval(mins => p_tz_offset_minutes) AS start_utc
  )
  SELECT
    to_char(m.created_at - make_interval(mins => p_tz_offset_minutes), 'YYYY-MM-DD') AS day_key,
    COUNT(*) FILTER (WHERE m.sender_type = 'customer')::BIGINT AS incoming,
    COUNT(*) FILTER (WHERE m.sender_type <> 'customer')::BIGINT AS outgoing
  FROM public.messages m
  CROSS JOIN bounds b
  WHERE m.created_at >= b.start_utc
  GROUP BY 1
  ORDER BY 1;
$$;

GRANT EXECUTE ON FUNCTION public.get_dashboard_conversations_series(INT, INT) TO authenticated;

-- 3. Dashboard: response time aggregation (last 14 days)
CREATE OR REPLACE FUNCTION public.get_dashboard_response_time(
  p_tz_offset_minutes INT DEFAULT 0
)
RETURNS TABLE (
  dow INT,
  avg_minutes DOUBLE PRECISION,
  samples BIGINT,
  this_week_avg DOUBLE PRECISION,
  last_week_avg DOUBLE PRECISION
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH local_now AS (
    SELECT (NOW() - make_interval(mins => p_tz_offset_minutes)) AS ts
  ),
  bounds AS (
    SELECT
      date_trunc('week', ts) AS this_week_start_local,
      date_trunc('week', ts) - INTERVAL '7 days' AS last_week_start_local,
      (date_trunc('day', ts) - INTERVAL '13 days') + make_interval(mins => p_tz_offset_minutes) AS start_utc
    FROM local_now
  ),
  ordered AS (
    SELECT
      m.conversation_id,
      m.sender_type,
      m.created_at,
      LAG(m.sender_type) OVER (PARTITION BY m.conversation_id ORDER BY m.created_at) AS prev_sender
    FROM public.messages m
    CROSS JOIN bounds b
    WHERE m.created_at >= b.start_utc
  ),
  first_inbound AS (
    -- Keep only the start of each customer turn so double-messages don't inflate averages
    SELECT
      conversation_id,
      created_at AS customer_at
    FROM ordered
    WHERE sender_type = 'customer'
      AND (prev_sender IS NULL OR prev_sender <> 'customer')
  ),
  paired AS (
    SELECT
      fi.customer_at,
      (
        SELECT MIN(m2.created_at)
        FROM public.messages m2
        WHERE m2.conversation_id = fi.conversation_id
          AND m2.sender_type <> 'customer'
          AND m2.created_at > fi.customer_at
      ) AS response_at
    FROM first_inbound fi
  ),
  samples_calc AS (
    SELECT
      p.customer_at - make_interval(mins => p_tz_offset_minutes) AS customer_local,
      EXTRACT(EPOCH FROM (p.response_at - p.customer_at)) / 60.0 AS diff_min
    FROM paired p
    WHERE p.response_at IS NOT NULL
      AND p.response_at >= p.customer_at
  ),
  dow_agg AS (
    SELECT
      (EXTRACT(ISODOW FROM s.customer_local)::INT - 1) AS dow,
      AVG(s.diff_min) AS avg_minutes,
      COUNT(*)::BIGINT AS samples
    FROM samples_calc s
    GROUP BY 1
  ),
  week_agg AS (
    SELECT
      AVG(s.diff_min) FILTER (WHERE s.customer_local >= b.this_week_start_local) AS this_week_avg,
      AVG(s.diff_min) FILTER (
        WHERE s.customer_local >= b.last_week_start_local
          AND s.customer_local < b.this_week_start_local
      ) AS last_week_avg
    FROM samples_calc s
    CROSS JOIN bounds b
  )
  SELECT
    d.dow,
    da.avg_minutes,
    COALESCE(da.samples, 0)::BIGINT AS samples,
    wa.this_week_avg,
    wa.last_week_avg
  FROM generate_series(0, 6) AS d(dow)
  LEFT JOIN dow_agg da ON da.dow = d.dow
  CROSS JOIN week_agg wa
  ORDER BY d.dow;
$$;

GRANT EXECUTE ON FUNCTION public.get_dashboard_response_time(INT) TO authenticated;

-- 4. Log & stale-row retention cleanup (service_role only)
CREATE OR REPLACE FUNCTION public.cleanup_old_logs(
  p_retention_days INT DEFAULT 30
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cutoff TIMESTAMPTZ := NOW() - make_interval(days => GREATEST(7, p_retention_days));
  v_auto_logs INT := 0;
  v_pending INT := 0;
  v_flow_events INT := 0;
  v_flow_runs INT := 0;
  v_notifs INT := 0;
  v_ai_logs INT := 0;
BEGIN
  DELETE FROM public.automation_logs WHERE created_at < v_cutoff;
  GET DIAGNOSTICS v_auto_logs = ROW_COUNT;

  DELETE FROM public.automation_pending_executions
  WHERE status IN ('completed', 'failed', 'cancelled')
    AND run_at < v_cutoff;
  GET DIAGNOSTICS v_pending = ROW_COUNT;

  DELETE FROM public.flow_run_events WHERE created_at < v_cutoff;
  GET DIAGNOSTICS v_flow_events = ROW_COUNT;

  DELETE FROM public.flow_runs
  WHERE status <> 'active'
    AND COALESCE(ended_at, last_advanced_at) < v_cutoff;
  GET DIAGNOSTICS v_flow_runs = ROW_COUNT;

  DELETE FROM public.notifications
  WHERE read_at IS NOT NULL
    AND created_at < v_cutoff;
  GET DIAGNOSTICS v_notifs = ROW_COUNT;

  IF to_regclass('public.ai_usage_log') IS NOT NULL THEN
    DELETE FROM public.ai_usage_log WHERE created_at < v_cutoff;
    GET DIAGNOSTICS v_ai_logs = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'cutoff', v_cutoff,
    'automation_logs', v_auto_logs,
    'automation_pending_executions', v_pending,
    'flow_run_events', v_flow_events,
    'flow_runs', v_flow_runs,
    'notifications', v_notifs,
    'ai_usage_log', v_ai_logs
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_old_logs(INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cleanup_old_logs(INT) TO service_role;
