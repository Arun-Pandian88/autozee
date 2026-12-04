"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import type { Conversation } from "@/types";

/**
 * Count of conversations with at least one unread inbound message for
 * the current account. Used by the sidebar to surface a green dot on the
 * Inbox nav entry when the user is elsewhere in the app.
 */
export function useTotalUnread(): number {
  const { accountId } = useAuth();
  const [total, setTotal] = useState(0);

  // Track only conversation IDs that currently have unread_count > 0 so
  // we never fetch thousands of read conversations on mount.
  const unreadIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!accountId) return;

    const supabase = createClient();
    let cancelled = false;

    (async () => {
      const { data, error } = await supabase
        .from("conversations")
        .select("id")
        .eq("account_id", accountId)
        .gt("unread_count", 0)
        .limit(500);
      if (cancelled || error || !data) return;

      const set = new Set<string>();
      for (const row of data as { id: string }[]) {
        set.add(row.id);
      }
      unreadIdsRef.current = set;
      setTotal(set.size);
    })();

    const channel = supabase
      .channel(`total-unread-realtime:${accountId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "conversations",
          filter: `account_id=eq.${accountId}`,
        },
        (payload: { eventType: string; new: Record<string, unknown>; old: Record<string, unknown> }) => {
          const set = unreadIdsRef.current;
          if (payload.eventType === "DELETE") {
            const oldRow = payload.old as unknown as Partial<Conversation>;
            if (oldRow.id) set.delete(oldRow.id);
          } else {
            const row = payload.new as unknown as Conversation;
            if ((row.unread_count ?? 0) > 0) set.add(row.id);
            else set.delete(row.id);
          }
          setTotal(set.size);
        },
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [accountId]);

  return total;
}
