"use client";

import { useEffect, useRef } from "react";

import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { HEARTBEAT_MS, IDLE_AFTER_MS, type StoredPresence } from "@/lib/presence";

/**
 * PresenceHeartbeat — headless. Mount ONCE per signed-in dashboard tab
 * (in the dashboard shell, below the auth gate). Reports this tab's
 * presence to the `member_presence` table via the `touch_presence` RPC
 * roughly every HEARTBEAT_MS.
 *
 * The client only ever reports 'online' or 'away':
 *   - 'away'   when the tab is hidden, or no user input for IDLE_AFTER_MS
 *   - 'online' otherwise
 * It keeps heartbeating while away (so the row stays fresh, i.e. not
 * offline). When the tab closes the beats simply stop and viewers derive
 * 'offline' from staleness — no unreliable unload write needed.
 */
export function PresenceHeartbeat() {
  const { accountId } = useAuth();

  // 0 = "never recorded"; set on mount so we don't read the clock during
  // render (impure). Until the effect runs the tab counts as active.
  const lastActivityRef = useRef<number>(0);

  useEffect(() => {
    // Hold off until the account is known. Beating during the brief
    // window on a fresh signup — authed but profile/account row not yet
    // created — would make touch_presence raise "No account for caller"
    // and log a spurious error. The effect re-runs once accountId lands.
    if (!accountId) return;

    const supabase = createClient();
    let cancelled = false;
    let lastBeatAt = 0;
    let lastStatus: StoredPresence | null = null;
    let interval: ReturnType<typeof setInterval> | null = null;
    lastActivityRef.current = Date.now();

    const markActive = () => {
      lastActivityRef.current = Date.now();
    };

    const currentStatus = (): StoredPresence => {
      if (typeof document !== "undefined" && document.hidden) return "away";
      if (Date.now() - lastActivityRef.current > IDLE_AFTER_MS) return "away";
      return "online";
    };

    const beat = async (force = false) => {
      if (cancelled) return;
      const status = currentStatus();
      const t = Date.now();
      // Coalesce bursts (visibilitychange + focus) unless status changed,
      // and avoid repeating identical RPCs faster than 10s.
      if (!force && lastStatus === status && t - lastBeatAt < 10_000) return;
      if (t - lastBeatAt < 1_000 && lastStatus === status) return;
      lastBeatAt = t;
      lastStatus = status;
      const { error } = await supabase.rpc("touch_presence", {
        p_status: status,
      });
      if (error && !cancelled) {
        // Non-fatal: presence is best-effort. Ignore standard network disconnects
        // to avoid spamming the console when the user is offline or during hot-reload.
        if (error.message !== "TypeError: Failed to fetch" && !error.message.includes("Failed to fetch")) {
          console.error("[PresenceHeartbeat] touch_presence failed:", error.message);
        }
      }
    };

    const startInterval = () => {
      if (interval) return;
      interval = setInterval(() => {
        if (typeof document !== "undefined" && document.hidden) return;
        void beat();
      }, HEARTBEAT_MS);
    };

    const stopInterval = () => {
      if (!interval) return;
      clearInterval(interval);
      interval = null;
    };

    // Activity listeners. `passive` so we never block scroll/input.
    const activityEvents: (keyof DocumentEventMap)[] = [
      "mousemove",
      "keydown",
      "pointerdown",
      "scroll",
    ];
    activityEvents.forEach((e) =>
      document.addEventListener(e, markActive, { passive: true }),
    );

    // Pause periodic heartbeats while the tab is hidden to save Supabase
    // RPC + Realtime quota; send one 'away' beat when hiding and resume
    // immediately on return.
    const onVisibilityOrFocus = () => {
      if (typeof document !== "undefined" && document.hidden) {
        stopInterval();
        void beat(true);
      } else {
        markActive();
        void beat();
        startInterval();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityOrFocus);
    window.addEventListener("focus", onVisibilityOrFocus);

    if (typeof document === "undefined" || !document.hidden) {
      void beat(true);
      startInterval();
    }

    return () => {
      cancelled = true;
      stopInterval();
      activityEvents.forEach((e) =>
        document.removeEventListener(e, markActive),
      );
      document.removeEventListener("visibilitychange", onVisibilityOrFocus);
      window.removeEventListener("focus", onVisibilityOrFocus);
    };
  }, [accountId]);

  return null;
}
