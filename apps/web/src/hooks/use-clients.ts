/**
 * Client Management Hook — multi-account edition.
 *
 * `useClients` returns all registered accounts as `MockClient[]` so every
 * existing UI component (StatusMonitor, StatsOverview, etc.) works without
 * changes. Each account maps to one `MockClient` whose `id` is the string
 * representation of its `deviceId`.
 *
 * Per-account operations (pair, disconnect, send) are exposed as mutations
 * that take a `deviceId`.
 */

import * as wa from "@/lib/whatsapp/client";
import type { AccountDto, StatusDto } from "@/lib/whatsapp/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { ClientStatus } from "@/components/status-monitor";
import { waKeys } from "./use-whatsapp-state";

// ============================================================================
// TYPES
// ============================================================================

export type { ClientStatus };

export interface MockClient {
  id: string; // String(deviceId)
  deviceId: number;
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

function accountDtoToClient(dto: AccountDto): MockClient {
  const status = deriveStatus(dto);
  return {
    id: String(dto.deviceId),
    deviceId: dto.deviceId,
    name: dto.pushName ?? dto.label,
    phoneNumber: dto.pn ?? "",
    status,
    lastConnected: dto.connected ? new Date() : null,
    messagesSent: 0,
    messagesDelivered: 0,
    messagesFailed: 0,
    createdAt: new Date(),
  };
}

function statusDtoToClient(dto: StatusDto, label: string): MockClient {
  const status = deriveStatusFromDto(dto);
  return {
    id: String(dto.deviceId),
    deviceId: dto.deviceId,
    name: dto.pushName ?? label,
    phoneNumber: dto.pn ?? "",
    status,
    lastConnected: dto.connected ? new Date() : null,
    messagesSent: 0,
    messagesDelivered: 0,
    messagesFailed: 0,
    createdAt: new Date(),
  };
}

function deriveStatus(dto: AccountDto): ClientStatus {
  if (!dto.running) return "disconnected";
  if (dto.connected) return "connected";
  if (dto.paired) return "connecting";
  return "disconnected";
}

function deriveStatusFromDto(dto: StatusDto): ClientStatus {
  if (dto.connected && dto.loggedIn) return "connected";
  if (dto.connected && !dto.loggedIn) return "connecting";
  if (dto.paired && !dto.connected) return "disconnected";
  return "disconnected";
}

// ============================================================================
// HOOKS
// ============================================================================

/**
 * Returns all registered accounts as `MockClient[]`.
 * Subscribes to pair success/error events for every running account so the
 * list updates immediately when pairing completes.
 */
export function useClients(filters?: ClientFilters) {
  const queryClient = useQueryClient();

  // Invalidate when any account's status query updates.
  useEffect(() => {
    const unsub = queryClient.getQueryCache().subscribe((event) => {
      if (
        event.type === "updated" &&
        Array.isArray(event.query.queryKey) &&
        event.query.queryKey[0] === "wa-status"
      ) {
        queryClient.invalidateQueries({ queryKey: clientKeys.lists() });
      }
    });
    return unsub;
  }, [queryClient]);

  return useQuery({
    queryKey: clientKeys.list(filters),
    queryFn: async (): Promise<MockClient[]> => {
      const accounts = await wa.listAccounts();
      let clients = accounts.map(accountDtoToClient);

      if (filters?.status) {
        clients = clients.filter((c) => c.status === filters.status);
      }
      if (filters?.search) {
        const q = filters.search.toLowerCase();
        clients = clients.filter(
          (c) => c.name.toLowerCase().includes(q) || c.phoneNumber.includes(q),
        );
      }

      return clients;
    },
    staleTime: 5_000,
    refetchInterval: 10_000,
  });
}

/** Fetch a single client by its string id (= String(deviceId)). */
export function useClient(id: string) {
  const deviceId = Number(id);
  return useQuery({
    queryKey: clientKeys.detail(id),
    queryFn: async (): Promise<MockClient | null> => {
      if (!deviceId) return null;
      const dto = await wa.status(deviceId);
      return statusDtoToClient(dto, id);
    },
    enabled: !!id && !isNaN(deviceId),
    staleTime: 5_000,
  });
}

// ============================================================================
// MUTATIONS
// ============================================================================

/** Add a new account (opens the pairing flow). Returns the new deviceId. */
export function useAddAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (label: string) => wa.addAccount(label),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: clientKeys.lists() });
      queryClient.invalidateQueries({ queryKey: waKeys.accounts });
    },
  });
}

/** Request a pair code for an existing (unpaired) account. */
export function useRequestPairCode() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      deviceId,
      phoneNumber,
      customCode,
    }: {
      deviceId: number;
      phoneNumber: string;
      customCode?: string;
    }) => wa.requestPairCode(deviceId, phoneNumber, customCode),
    onSuccess: (_data, { deviceId }) => {
      queryClient.invalidateQueries({ queryKey: clientKeys.lists() });
      queryClient.invalidateQueries({ queryKey: waKeys.status(deviceId) });
    },
  });
}

/** Disconnect one account (keeps it in the registry). */
export function useDisconnectClient() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (deviceId: number) => wa.disconnect(deviceId),
    onSuccess: (_data, deviceId) => {
      queryClient.invalidateQueries({ queryKey: clientKeys.lists() });
      queryClient.invalidateQueries({ queryKey: waKeys.status(deviceId) });
    },
  });
}

/** Permanently remove an account. */
export function useRemoveAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (deviceId: number) => wa.removeAccount(deviceId),
    onSuccess: (_data, deviceId) => {
      queryClient.invalidateQueries({ queryKey: clientKeys.lists() });
      queryClient.invalidateQueries({ queryKey: waKeys.accounts });
      queryClient.removeQueries({ queryKey: waKeys.status(deviceId) });
    },
  });
}

// ---- Stubs kept for API compatibility -----------------------------------

export function useCreateClient() {
  return useMutation({
    mutationFn: async (_input: CreateClientInput) => {
      throw new Error("Use useAddAccount() to add a new WhatsApp account.");
    },
  });
}

export function useUpdateClient() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: UpdateClientInput): Promise<MockClient> => {
      const dto = await wa.status(Number(input.id));
      return statusDtoToClient(dto, input.id);
    },
    onSuccess: (_data, input) => {
      queryClient.invalidateQueries({ queryKey: clientKeys.lists() });
      queryClient.invalidateQueries({
        queryKey: waKeys.status(Number(input.id)),
      });
    },
  });
}

export function useDeleteClient() {
  return useRemoveAccount();
}

export function useUpdateClientStatus() {
  const update = useUpdateClient();
  return {
    ...update,
    mutate: (clientId: string, _status: ClientStatus) =>
      update.mutate({ id: clientId }),
    mutateAsync: (clientId: string, _status: ClientStatus) =>
      update.mutateAsync({ id: clientId }),
  };
}

export function useClientManagement(filters?: ClientFilters) {
  const clientsQuery = useClients(filters);
  const addMutation = useAddAccount();
  const updateMutation = useUpdateClient();
  const removeMutation = useRemoveAccount();
  const updateStatusMutation = useUpdateClientStatus();

  return {
    clients: clientsQuery.data ?? [],
    isLoading: clientsQuery.isLoading,
    isError: clientsQuery.isError,
    error: clientsQuery.error,
    refetch: clientsQuery.refetch,

    createClient: addMutation.mutate,
    createClientAsync: addMutation.mutateAsync,
    isCreating: addMutation.isPending,

    updateClient: updateMutation.mutate,
    updateClientAsync: updateMutation.mutateAsync,
    isUpdating: updateMutation.isPending,

    updateClientStatus: updateStatusMutation.mutate,
    updateClientStatusAsync: updateStatusMutation.mutateAsync,
    isUpdatingStatus: updateStatusMutation.isPending,

    deleteClient: removeMutation.mutate,
    deleteClientAsync: removeMutation.mutateAsync,
    isDeleting: removeMutation.isPending,
  };
}

export function useClientsCount() {
  const { data } = useClients();
  return { data: data?.length ?? 0 };
}

export function useConnectedClientsCount() {
  const { data } = useClients();
  return { data: data?.filter((c) => c.status === "connected").length ?? 0 };
}
