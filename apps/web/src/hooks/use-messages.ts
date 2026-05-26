/**
 * Message Management Hook — live WhatsApp backend
 *
 * Incoming messages are accumulated in the TanStack Query cache via the
 * `whatsapp:message` Tauri event. Outbound messages go through
 * `wa_send_text_message`.
 *
 * The `Message` / `MessageStatus` shapes are kept compatible with the old
 * mock-based hook so the rest of the UI needs no changes.
 */

import * as wa from "@/lib/whatsapp/client";
import type { MessageEvent } from "@/lib/whatsapp/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

// ============================================================================
// TYPES  (kept compatible with the old mock shape)
// ============================================================================

export type MessageStatus =
  | "pending"
  | "sent"
  | "delivered"
  | "read"
  | "failed";

export interface Message {
  id: string;
  clientId: string;
  recipient: string;
  content: string;
  status: MessageStatus;
  sentAt: Date;
  deliveredAt?: Date;
  readAt?: Date;
  templateId?: string;
  error?: string;
  // Extra fields from the live backend (not in the mock shape, but harmless).
  fromMe?: boolean;
  sender?: string;
  isGroup?: boolean;
  pushName?: string | null;
}

export interface MessageFilters {
  clientId?: string;
  status?: MessageStatus;
  recipient?: string;
  dateFrom?: Date;
  dateTo?: Date;
}

export interface SendMessageInput {
  clientId: string;
  recipient: string;
  content: string;
  templateId?: string;
}

export interface UpdateMessageStatusInput {
  id: string;
  status: MessageStatus;
  deliveredAt?: Date;
  readAt?: Date;
  error?: string;
}

// ============================================================================
// QUERY KEYS
// ============================================================================

export const messageKeys = {
  all: ["messages"] as const,
  lists: () => [...messageKeys.all, "list"] as const,
  list: (filters?: MessageFilters) =>
    [...messageKeys.lists(), filters] as const,
  details: () => [...messageKeys.all, "detail"] as const,
  detail: (id: string) => [...messageKeys.details(), id] as const,
  byClient: (clientId: string) =>
    [...messageKeys.all, "client", clientId] as const,
};

// Internal raw cache key — the full unfiltered list lives here.
const RAW_MESSAGES_KEY = ["messages", "__raw"] as const;

// ============================================================================
// HELPERS
// ============================================================================

function waEventToMessage(event: MessageEvent, deviceId: number): Message {
  return {
    id: event.id,
    clientId: String(deviceId),
    recipient: event.chat,
    content: event.text ?? event.caption ?? "",
    status: event.fromMe ? "sent" : "delivered",
    sentAt: new Date(event.timestampMs),
    fromMe: event.fromMe,
    sender: event.sender,
    isGroup: event.isGroup,
    pushName: event.pushName,
  };
}

function applyFilters(
  messages: Message[],
  filters?: MessageFilters,
): Message[] {
  let result = messages;

  if (filters?.clientId) {
    result = result.filter((m) => m.clientId === filters.clientId);
  }
  if (filters?.status) {
    result = result.filter((m) => m.status === filters.status);
  }
  if (filters?.recipient) {
    const r = filters.recipient;
    result = result.filter((m) => m.recipient.includes(r));
  }
  if (filters?.dateFrom) {
    const from = filters.dateFrom;
    result = result.filter((m) => m.sentAt >= from);
  }
  if (filters?.dateTo) {
    const to = filters.dateTo;
    result = result.filter((m) => m.sentAt <= to);
  }

  return result.sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime());
}

// ============================================================================
// EVENT SUBSCRIPTION
// ============================================================================

/**
 * Subscribe to `whatsapp:{deviceId}:message` and `whatsapp:{deviceId}:receipt`
 * events for all running accounts and accumulate them into the query cache.
 * Call once near the root of the component tree (e.g. in `__root.tsx`).
 */
export function useMessageEventSubscription() {
  const queryClient = useQueryClient();

  // Get the list of running device IDs from the accounts cache.
  const runningDeviceIds: number[] = (() => {
    const accounts = queryClient.getQueryData<
      import("@/lib/whatsapp/client").AccountDto[]
    >(["wa-accounts"]);
    return (accounts ?? []).filter((a) => a.running).map((a) => a.deviceId);
  })();

  useEffect(() => {
    if (runningDeviceIds.length === 0) return;

    const unlisteners: Array<() => void> = [];

    for (const deviceId of runningDeviceIds) {
      // Incoming / outgoing messages.
      wa.onMessage(deviceId, (event: MessageEvent) => {
        const newMessage = waEventToMessage(event, deviceId);

        queryClient.setQueryData<Message[]>(RAW_MESSAGES_KEY, (prev = []) => {
          if (prev.some((m) => m.id === newMessage.id)) return prev;
          return [newMessage, ...prev];
        });

        queryClient.invalidateQueries({ queryKey: messageKeys.lists() });
      }).then((fn) => unlisteners.push(fn));

      // Read / delivery receipts.
      wa.onReceipt(deviceId, (receipt) => {
        const ids: string[] = (receipt as any).messageIds ?? [];
        const kind: string =
          (receipt as any).type ?? (receipt as any).kind ?? "";

        if (ids.length === 0) return;

        queryClient.setQueryData<Message[]>(RAW_MESSAGES_KEY, (prev = []) =>
          prev.map((m) => {
            if (!ids.includes(m.id)) return m;
            if (kind === "read")
              return {
                ...m,
                status: "read" as MessageStatus,
                readAt: new Date(),
              };
            if (kind === "delivery")
              return {
                ...m,
                status: "delivered" as MessageStatus,
                deliveredAt: new Date(),
              };
            return m;
          }),
        );

        queryClient.invalidateQueries({ queryKey: messageKeys.lists() });
      }).then((fn) => unlisteners.push(fn));
    }

    return () => {
      unlisteners.forEach((fn) => fn());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryClient, runningDeviceIds.join(",")]);
}

// ============================================================================
// HOOKS
// ============================================================================

/**
 * Returns messages from the in-memory cache, optionally filtered.
 * The cache is populated by `useMessageEventSubscription`.
 */
export function useMessages(filters?: MessageFilters) {
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: messageKeys.list(filters),
    queryFn: (): Message[] => {
      const raw = queryClient.getQueryData<Message[]>(RAW_MESSAGES_KEY) ?? [];
      return applyFilters(raw, filters);
    },
    // Never mark stale — updates come from events, not polling.
    staleTime: Infinity,
  });
}

/**
 * Returns messages for a specific client (always "primary" in single-account mode).
 */
export function useClientMessages(clientId: string) {
  return useMessages({ clientId });
}

/**
 * Returns a single message by ID from the cache.
 */
export function useMessage(id: string) {
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: messageKeys.detail(id),
    queryFn: (): Message | null => {
      const raw = queryClient.getQueryData<Message[]>(RAW_MESSAGES_KEY) ?? [];
      return raw.find((m) => m.id === id) ?? null;
    },
    enabled: !!id,
    staleTime: Infinity,
  });
}

/**
 * Send a text message via the Tauri backend.
 */
export function useSendMessage() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: SendMessageInput): Promise<Message> => {
      const deviceId = Number(input.clientId);
      const sent = await wa.sendText(deviceId, input.recipient, input.content);
      return {
        id: sent.messageId,
        clientId: input.clientId,
        recipient: sent.chatJid,
        content: input.content,
        status: "sent",
        sentAt: new Date(),
        fromMe: true,
        ...(input.templateId && { templateId: input.templateId }),
      };
    },
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: messageKeys.lists() });

      const optimistic: Message = {
        id: `temp-${Date.now()}`,
        clientId: "primary",
        recipient: input.recipient,
        content: input.content,
        status: "pending",
        sentAt: new Date(),
        fromMe: true,
      };

      queryClient.setQueryData<Message[]>(RAW_MESSAGES_KEY, (prev = []) => [
        optimistic,
        ...prev,
      ]);

      return { optimisticId: optimistic.id };
    },
    onSuccess: (newMessage, _input, context) => {
      queryClient.setQueryData<Message[]>(RAW_MESSAGES_KEY, (prev = []) =>
        prev.map((m) => (m.id === context?.optimisticId ? newMessage : m)),
      );
      queryClient.invalidateQueries({ queryKey: messageKeys.lists() });
    },
    onError: (_error, _input, context) => {
      queryClient.setQueryData<Message[]>(RAW_MESSAGES_KEY, (prev = []) =>
        prev.map((m) =>
          m.id === context?.optimisticId
            ? { ...m, status: "failed" as MessageStatus }
            : m,
        ),
      );
      queryClient.invalidateQueries({ queryKey: messageKeys.lists() });
    },
  });
}

/**
 * Update a message's status in the local cache (e.g. after a receipt).
 */
export function useUpdateMessageStatus() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: UpdateMessageStatusInput): Promise<Message> => {
      const raw = queryClient.getQueryData<Message[]>(RAW_MESSAGES_KEY) ?? [];
      const existing = raw.find((m) => m.id === input.id);
      if (!existing) throw new Error(`Message ${input.id} not found in cache`);
      return { ...existing, ...input };
    },
    onSuccess: (updated) => {
      queryClient.setQueryData<Message[]>(RAW_MESSAGES_KEY, (prev = []) =>
        prev.map((m) => (m.id === updated.id ? updated : m)),
      );
      queryClient.invalidateQueries({ queryKey: messageKeys.lists() });
    },
  });
}

/**
 * Remove a message from the local cache.
 */
export function useDeleteMessage() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      queryClient.setQueryData<Message[]>(RAW_MESSAGES_KEY, (prev = []) =>
        prev.filter((m) => m.id !== id),
      );
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: messageKeys.lists() });
    },
  });
}

/**
 * Compound hook — same surface as the old mock version.
 */
export function useMessageManagement(filters?: MessageFilters) {
  const messagesQuery = useMessages(filters);
  const sendMutation = useSendMessage();
  const updateStatusMutation = useUpdateMessageStatus();
  const deleteMutation = useDeleteMessage();

  return {
    messages: messagesQuery.data ?? [],
    isLoading: messagesQuery.isLoading,
    isError: messagesQuery.isError,
    error: messagesQuery.error,
    refetch: messagesQuery.refetch,

    sendMessage: sendMutation.mutate,
    sendMessageAsync: sendMutation.mutateAsync,
    isSending: sendMutation.isPending,

    updateMessageStatus: updateStatusMutation.mutate,
    updateMessageStatusAsync: updateStatusMutation.mutateAsync,
    isUpdatingStatus: updateStatusMutation.isPending,

    deleteMessage: deleteMutation.mutate,
    deleteMessageAsync: deleteMutation.mutateAsync,
    isDeleting: deleteMutation.isPending,
  };
}
