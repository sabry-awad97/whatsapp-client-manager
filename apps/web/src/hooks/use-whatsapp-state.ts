/**
 * Core hook that subscribes to the WhatsApp backend state.
 *
 * Wraps `wa_status` (polled) and `whatsapp:state` (event-driven) into a
 * single reactive source. All other hooks that need connection state derive
 * from this one.
 */

import * as wa from "@/lib/whatsapp/client";
import type { StateEvent, StatusDto } from "@/lib/whatsapp/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

export const waStateKeys = {
  all: ["wa-state"] as const,
  status: () => [...waStateKeys.all, "status"] as const,
};

/**
 * Polls `wa_status` every 10 s and also invalidates on every
 * `whatsapp:state` event so the UI reacts immediately to connect /
 * disconnect transitions.
 */
export function useWaStatus() {
  const queryClient = useQueryClient();

  // Subscribe to live state events and invalidate the status query so
  // `useQuery` re-fetches with the latest data.
  useEffect(() => {
    let unlisten: (() => void) | undefined;

    wa.onState((event: StateEvent) => {
      // Optimistically patch the cached status so the UI updates before
      // the next poll completes.
      queryClient.setQueryData<StatusDto>(waStateKeys.status(), (prev) => {
        if (!prev) return prev;
        switch (event.kind) {
          case "connected":
            return { ...prev, connected: true };
          case "disconnected":
          case "logged_out":
          case "stream_replaced":
            return { ...prev, connected: false, loggedIn: false };
          default:
            return prev;
        }
      });

      // Then trigger a real re-fetch to get the authoritative state.
      queryClient.invalidateQueries({ queryKey: waStateKeys.status() });
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      unlisten?.();
    };
  }, [queryClient]);

  return useQuery({
    queryKey: waStateKeys.status(),
    queryFn: () => wa.status(),
    // Poll every 10 s as a fallback; events drive most updates.
    refetchInterval: 10_000,
    // Keep stale data visible while re-fetching.
    staleTime: 5_000,
  });
}

/**
 * Convenience: returns `true` when the WhatsApp socket is connected.
 */
export function useWaConnected(): boolean {
  const { data } = useWaStatus();
  return data?.connected ?? false;
}
