/**
 * Client Management Hook — live WhatsApp backend
 *
 * The app manages a single WhatsApp account (one `Client`). This hook
 * exposes that account as a list of one `ClientStatusItem` so the existing
 * UI components (StatusMonitor, StatsOverview, etc.) need no changes.
 *
 * Pairing flow:
 *   1. Call `requestPairCode(phoneNumber)` — returns the 8-char code.
 *   2. User enters the code on their phone.
 *   3. `whatsapp:pair:success` fires → status transitions to connected.
 *
 * The `MockClient` shape is preserved so downstream hooks (use-metrics)
 * continue to work without modification.
 */

import * as wa from "@/lib/whatsapp/client";
import type { StatusDto } from "@/lib/whatsapp/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { ClientStatus } from "@/components/status-monitor";
import { waStateKeys } from "./use-whatsapp-state";

// ============================================================================
// TYPES  (kept compatible with the old MockClient shape)
// ============================================================================

export type { ClientStatus };

export interface MockClient {
  id: string;
  name: string;
  phoneNumber: string;
  status: ClientStatus;
  lastConnected: Date | null;
  messagesSent: number;
  messagesDelivered: number;
  messagesFailed: number;
  createdAt: Date;
}

export interface ClientFilters {
  status?: ClientStatus;
  search?: string;
}

export interface CreateClientInput {
  name: string;
  phoneNumber: string;
}

export interface UpdateClientInput {
  id: string;
  name?: string;
  phoneNumber?: string;
  status?: ClientStatus;
}

// ============================================================================
// QUERY KEYS
// ============================================================================

export const clientKeys = {
  all: ["clients"] as const,
  lists: () => [...clientKeys.all, "list"] as const,
  list: (filters?: ClientFilters) => [...clientKeys.lists(), filters] as const,
  details: () => [...clientKeys.all, "detail"] as const,
  detail: (id: string) => [...clientKeys.details(), id] as const,
};

// ============================================================================
// HELPERS
// ============================================================================

/** Map a `StatusDto` from the Rust backend to the UI's `MockClient` shape. */
function statusDtoToClient(dto: StatusDto): MockClient {
  const status = deriveClientStatus(dto);
  return {
    id: "primary",
    name: dto.pushName ?? "WhatsApp Account",
    phoneNumber: dto.pn ?? "",
    status,
    lastConnected: dto.connected ? new Date() : null,
    // Message counters are not tracked by wa-rs; keep at 0 until we add
    // a local counter layer on top of the message event stream.
    messagesSent: 0,
    messagesDelivered: 0,
    messagesFailed: 0,
    createdAt: new Date(),
  };
}

function deriveClientStatus(dto: StatusDto): ClientStatus {
  if (dto.connected && dto.loggedIn) return "connected";
  if (dto.connected && !dto.loggedIn) return "connecting";
  if (dto.paired && !dto.connected) return "disconnected";
  return "disconnected";
}

// ============================================================================
// HOOKS
// ============================================================================

/**
 * Returns the single WhatsApp account as a one-element array so the
 * existing multi-client UI components work without changes.
 */
export function useClients(filters?: ClientFilters) {
  const queryClient = useQueryClient();

  // Re-fetch clients whenever the underlying WA state changes.
  useEffect(() => {
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (
        event.type === "updated" &&
        JSON.stringify(event.query.queryKey) ===
          JSON.stringify(waStateKeys.status())
      ) {
        queryClient.invalidateQueries({ queryKey: clientKeys.lists() });
      }
    });
    return unsubscribe;
  }, [queryClient]);

  // Also listen to pair success/error events directly.
  useEffect(() => {
    let unlistenSuccess: (() => void) | undefined;
    let unlistenError: (() => void) | undefined;

    wa.onPairSuccess(() => {
      queryClient.invalidateQueries({ queryKey: clientKeys.lists() });
    }).then((fn) => {
      unlistenSuccess = fn;
    });

    wa.onPairError(() => {
      queryClient.invalidateQueries({ queryKey: clientKeys.lists() });
    }).then((fn) => {
      unlistenError = fn;
    });

    return () => {
      unlistenSuccess?.();
      unlistenError?.();
    };
  }, [queryClient]);

  return useQuery({
    queryKey: clientKeys.list(filters),
    queryFn: async (): Promise<MockClient[]> => {
      const dto = await wa.status();
      const client = statusDtoToClient(dto);

      // Apply optional filters (kept for API compatibility).
      if (filters?.status && client.status !== filters.status) return [];
      if (filters?.search) {
        const q = filters.search.toLowerCase();
        if (
          !client.name.toLowerCase().includes(q) &&
          !client.phoneNumber.includes(q)
        ) {
          return [];
        }
      }

      return [client];
    },
    staleTime: 5_000,
    refetchInterval: 10_000,
  });
}

/**
 * Fetch a single client by ID. Since there is only one account, any ID
 * other than `"primary"` returns `null`.
 */
export function useClient(id: string) {
  return useQuery({
    queryKey: clientKeys.detail(id),
    queryFn: async (): Promise<MockClient | null> => {
      if (id !== "primary") return null;
      const dto = await wa.status();
      return statusDtoToClient(dto);
    },
    enabled: !!id,
    staleTime: 5_000,
  });
}

/**
 * Pair a new WhatsApp account via pair code.
 * Returns the 8-character code to display to the user.
 */
export function useRequestPairCode() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      phoneNumber,
      customCode,
    }: {
      phoneNumber: string;
      customCode?: string;
    }) => wa.requestPairCode(phoneNumber, customCode),
    onSuccess: () => {
      // Status will update via the whatsapp:pair:success event; invalidate
      // now so the UI shows "connecting" immediately.
      queryClient.invalidateQueries({ queryKey: clientKeys.lists() });
    },
  });
}

/**
 * Disconnect the WhatsApp account.
 */
export function useDisconnectClient() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => wa.disconnect(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: clientKeys.lists() });
    },
  });
}

/**
 * Stub — kept for API compatibility with the old mock-based hook.
 * In the single-account model there is nothing to "create".
 */
export function useCreateClient() {
  return useMutation({
    mutationFn: async (_input: CreateClientInput) => {
      throw new Error(
        "Multi-account not supported. Use useRequestPairCode() to pair.",
      );
    },
  });
}

/**
 * Stub — kept for API compatibility.
 */
export function useUpdateClient() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (_input: UpdateClientInput): Promise<MockClient> => {
      const dto = await wa.status();
      return statusDtoToClient(dto);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: clientKeys.lists() });
    },
  });
}

/**
 * Stub — kept for API compatibility.
 */
export function useDeleteClient() {
  return useMutation({
    mutationFn: async (_id: string) => {
      throw new Error("Use useDisconnectClient() to disconnect the account.");
    },
  });
}

export function useUpdateClientStatus() {
  const update = useUpdateClient();
  return {
    ...update,
    mutate: (clientId: string, status: ClientStatus) =>
      update.mutate({ id: clientId, status }),
    mutateAsync: (clientId: string, status: ClientStatus) =>
      update.mutateAsync({ id: clientId, status }),
  };
}

/**
 * Compound hook — same surface as the old mock version.
 */
export function useClientManagement(filters?: ClientFilters) {
  const clientsQuery = useClients(filters);
  const createMutation = useCreateClient();
  const updateMutation = useUpdateClient();
  const deleteMutation = useDeleteClient();
  const updateStatusMutation = useUpdateClientStatus();

  return {
    clients: clientsQuery.data ?? [],
    isLoading: clientsQuery.isLoading,
    isError: clientsQuery.isError,
    error: clientsQuery.error,
    refetch: clientsQuery.refetch,

    createClient: createMutation.mutate,
    createClientAsync: createMutation.mutateAsync,
    isCreating: createMutation.isPending,

    updateClient: updateMutation.mutate,
    updateClientAsync: updateMutation.mutateAsync,
    isUpdating: updateMutation.isPending,

    updateClientStatus: updateStatusMutation.mutate,
    updateClientStatusAsync: updateStatusMutation.mutateAsync,
    isUpdatingStatus: updateStatusMutation.isPending,

    deleteClient: deleteMutation.mutate,
    deleteClientAsync: deleteMutation.mutateAsync,
    isDeleting: deleteMutation.isPending,
  };
}

/** Total number of clients (always 0 or 1 in single-account mode). */
export function useClientsCount() {
  const { data } = useClients();
  return { data: data?.length ?? 0 };
}

/** Number of currently connected clients. */
export function useConnectedClientsCount() {
  const { data } = useClients();
  return { data: data?.filter((c) => c.status === "connected").length ?? 0 };
}
