/**
 * Core hooks for multi-account WhatsApp state.
 *
 * `useWaAccounts` — polls `wa_list_accounts` and returns the full account
 *   list. This is the top-level data source for the accounts UI.
 *
 * `useWaStatus` — polls `wa_status` for a single device and subscribes to
 *   its `whatsapp:{deviceId}:state` event for instant updates.
 *
 * `useWaConnected` — convenience boolean for a single device.
 */

import * as wa from "@/lib/whatsapp/client";
import type { AccountDto, StateEvent, StatusDto } from "@/lib/whatsapp/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

// ============================================================================
// QUERY KEYS
// ============================================================================

export const waKeys = {
  accounts: ["wa-accounts"] as const,
  status: (deviceId: number) => ["wa-status", deviceId] as const,
};

// ============================================================================
// HOOKS
// ============================================================================

/**
 * Returns the full list of registered accounts.
 * Invalidated whenever an account is added or removed.
 */
export function useWaAccounts() {
  return useQuery({
    queryKey: waKeys.accounts,
    queryFn: () => wa.listAccounts(),
    refetchInterval: 15_000,
    staleTime: 5_000,
  });
}

/**
 * Polls `wa_status` for one device and subscribes to its state event so
 * connect / disconnect transitions update the UI immediately.
 */
export function useWaStatus(deviceId: number) {
  const queryClient = useQueryClient();

  useEffect(() => {
    let unlisten: (() => void) | undefined;

    wa.onState(deviceId, (event: StateEvent) => {
      queryClient.setQueryData<StatusDto>(waKeys.status(deviceId), (prev) => {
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
      queryClient.invalidateQueries({ queryKey: waKeys.status(deviceId) });
      // Also refresh the accounts list so the status badge updates.
      queryClient.invalidateQueries({ queryKey: waKeys.accounts });
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      unlisten?.();
    };
  }, [deviceId, queryClient]);

  return useQuery({
    queryKey: waKeys.status(deviceId),
    queryFn: () => wa.status(deviceId),
    refetchInterval: 10_000,
    staleTime: 5_000,
  });
}

/** Returns `true` when the given device is connected and logged in. */
export function useWaConnected(deviceId: number): boolean {
  const { data } = useWaStatus(deviceId);
  return (data?.connected && data?.loggedIn) ?? false;
}

// ============================================================================
// ACCOUNT LIFECYCLE MUTATIONS
// ============================================================================

/** Add a new account. Returns the new `deviceId`. */
export function useAddAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (label: string) => wa.addAccount(label),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: waKeys.accounts });
    },
  });
}

/** Permanently remove an account. */
export function useRemoveAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (deviceId: number) => wa.removeAccount(deviceId),
    onSuccess: (_data, deviceId) => {
      queryClient.invalidateQueries({ queryKey: waKeys.accounts });
      queryClient.removeQueries({ queryKey: waKeys.status(deviceId) });
    },
  });
}

// ============================================================================
// LEGACY COMPAT — kept so existing consumers of waStateKeys still compile
// ============================================================================

/** @deprecated Use `waKeys` instead. */
export const waStateKeys = {
  all: ["wa-state"] as const,
  status: () => [...waStateKeys.all, "status"] as const,
};
