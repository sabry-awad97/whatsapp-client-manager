/**
 * Activity Feed Hook — live WhatsApp backend
 *
 * Activities are derived from WhatsApp events:
 *   - `whatsapp:state`   → client_connected / client_disconnected
 *   - `whatsapp:message` → message_sent (fromMe) / message_delivered (incoming)
 *   - `whatsapp:error`   → error
 *   - `whatsapp:pair:*`  → info
 *
 * The `MockActivity` shape is preserved so `ActivityFeed` needs no changes.
 */

import * as wa from "@/lib/whatsapp/client";
import type { ActivityType } from "@/components/activity-feed";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

// ============================================================================
// TYPES  (kept compatible with the old mock shape)
// ============================================================================

export interface MockActivity {
  id: string;
  type: ActivityType;
  title: string;
  description?: string;
  timestamp: Date;
  metadata?: {
    clientName?: string;
    phoneNumber?: string;
    [key: string]: string | number | undefined;
  };
}

export interface ActivityFilters {
  type?: ActivityType;
  clientName?: string;
  dateFrom?: Date;
  dateTo?: Date;
  limit?: number;
}

// ============================================================================
// QUERY KEYS
// ============================================================================

export const activityKeys = {
  all: ["activities"] as const,
  lists: () => [...activityKeys.all, "list"] as const,
  list: (filters?: ActivityFilters) =>
    [...activityKeys.lists(), filters] as const,
  details: () => [...activityKeys.all, "detail"] as const,
  detail: (id: string) => [...activityKeys.details(), id] as const,
  byClient: (clientName: string) =>
    [...activityKeys.all, "client", clientName] as const,
  byType: (type: ActivityType) => [...activityKeys.all, "type", type] as const,
};

// Internal raw cache key.
const RAW_ACTIVITIES_KEY = ["activities", "__raw"] as const;

// Maximum number of activities to keep in memory.
const MAX_ACTIVITIES = 200;

// ============================================================================
// HELPERS
// ============================================================================

let _activityCounter = 0;
function nextId(): string {
  return `wa-activity-${Date.now()}-${++_activityCounter}`;
}

function applyFilters(
  activities: MockActivity[],
  filters?: ActivityFilters,
): MockActivity[] {
  let result = [...activities];

  if (filters?.type) {
    result = result.filter((a) => a.type === filters.type);
  }
  if (filters?.clientName) {
    const q = filters.clientName.toLowerCase();
    result = result.filter((a) =>
      a.metadata?.clientName?.toLowerCase().includes(q),
    );
  }
  if (filters?.dateFrom) {
    const from = filters.dateFrom;
    result = result.filter((a) => a.timestamp >= from);
  }
  if (filters?.dateTo) {
    const to = filters.dateTo;
    result = result.filter((a) => a.timestamp <= to);
  }

  result.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());

  if (filters?.limit && filters.limit > 0) {
    result = result.slice(0, filters.limit);
  }

  return result;
}

// ============================================================================
// EVENT SUBSCRIPTION
// ============================================================================

/**
 * Subscribe to WhatsApp events for all running accounts and accumulate them
 * as activities. Call once near the root of the component tree.
 */
export function useActivityEventSubscription() {
  const queryClient = useQueryClient();

  const runningDeviceIds: number[] = (() => {
    const accounts = queryClient.getQueryData<
      wa.AccountDto[]
    >(["wa-accounts"]);
    return (accounts ?? []).filter((a) => a.running).map((a) => a.deviceId);
  })();

  function push(activity: MockActivity) {
    queryClient.setQueryData<MockActivity[]>(
      RAW_ACTIVITIES_KEY,
      (prev = []) => {
        const next = [activity, ...prev];
        return next.slice(0, MAX_ACTIVITIES);
      },
    );
    queryClient.invalidateQueries({ queryKey: activityKeys.lists() });
  }

  useEffect(() => {
    if (runningDeviceIds.length === 0) return;

    const unlisteners: Array<() => void> = [];

    for (const deviceId of runningDeviceIds) {
      const label = `Account ${deviceId}`;

      wa.onState(deviceId, (event) => {
        switch (event.kind) {
          case "connected":
            push({
              id: nextId(),
              type: "client_connected",
              title: `${label} connected`,
              description: "The WhatsApp socket is now online.",
              timestamp: new Date(),
              metadata: { clientName: label },
            });
            break;
          case "disconnected":
            push({
              id: nextId(),
              type: "client_disconnected",
              title: `${label} disconnected`,
              description: "The WhatsApp socket went offline.",
              timestamp: new Date(),
              metadata: { clientName: label },
            });
            break;
          case "logged_out":
            push({
              id: nextId(),
              type: "client_disconnected",
              title: `${label} logged out`,
              description: event.reason ?? "Session ended.",
              timestamp: new Date(),
              metadata: { clientName: label },
            });
            break;
          case "connect_failure":
            push({
              id: nextId(),
              type: "error",
              title: "Connection failed",
              description: event.reason,
              timestamp: new Date(),
              metadata: { clientName: label },
            });
            break;
          case "temporary_ban":
            push({
              id: nextId(),
              type: "error",
              title: "Temporary ban",
              description: `${event.reason} (expires in ${event.expiresInSecs}s)`,
              timestamp: new Date(),
              metadata: { clientName: label },
            });
            break;
        }
      }).then((fn) => unlisteners.push(fn));

      wa.onMessage(deviceId, (event) => {
        if (event.fromMe) {
          push({
            id: nextId(),
            type: "message_sent",
            title: "Message sent",
            description: event.text ?? event.caption ?? "(media)",
            timestamp: new Date(event.timestampMs),
            metadata: { clientName: label, phoneNumber: event.chat },
          });
        } else {
          push({
            id: nextId(),
            type: "message_delivered",
            title: "Message received",
            description: event.text ?? event.caption ?? "(media)",
            timestamp: new Date(event.timestampMs),
            metadata: {
              clientName: event.pushName ?? event.sender,
              phoneNumber: event.chat,
            },
          });
        }
      }).then((fn) => unlisteners.push(fn));

      wa.onError(deviceId, (event) => {
        push({
          id: nextId(),
          type: "error",
          title: "WhatsApp error",
          description: event.message,
          timestamp: new Date(),
          metadata: { clientName: label },
        });
      }).then((fn) => unlisteners.push(fn));

      wa.onPairSuccess(deviceId, () => {
        push({
          id: nextId(),
          type: "client_connected",
          title: "Account paired",
          description: `${label} successfully linked.`,
          timestamp: new Date(),
          metadata: { clientName: label },
        });
      }).then((fn) => unlisteners.push(fn));

      wa.onPairError(deviceId, (event) => {
        push({
          id: nextId(),
          type: "error",
          title: "Pairing failed",
          description: (event as any).reason ?? "Unknown pairing error.",
          timestamp: new Date(),
          metadata: { clientName: label },
        });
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

export function useActivities(filters?: ActivityFilters) {
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: activityKeys.list(filters),
    queryFn: (): MockActivity[] => {
      const raw =
        queryClient.getQueryData<MockActivity[]>(RAW_ACTIVITIES_KEY) ?? [];
      return applyFilters(raw, filters);
    },
    staleTime: Infinity,
  });
}

export function useActivity(id: string) {
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: activityKeys.detail(id),
    queryFn: (): MockActivity | null => {
      const raw =
        queryClient.getQueryData<MockActivity[]>(RAW_ACTIVITIES_KEY) ?? [];
      return raw.find((a) => a.id === id) ?? null;
    },
    enabled: !!id,
    staleTime: Infinity,
  });
}

export function useClientActivities(clientName: string) {
  return useActivities({ clientName });
}

export function useActivitiesByType(type: ActivityType) {
  return useActivities({ type });
}

export function useRecentActivities(limit = 10) {
  return useActivities({ limit });
}

export function useActivityStats() {
  const { data: activities } = useActivities();

  const stats = {
    total: activities?.length ?? 0,
    byType: {} as Record<ActivityType, number>,
    recentCount: 0,
    lastActivity: activities?.[0]?.timestamp,
  };

  if (activities) {
    activities.forEach((a) => {
      stats.byType[a.type] = (stats.byType[a.type] ?? 0) + 1;
    });

    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    stats.recentCount = activities.filter(
      (a) => a.timestamp >= oneHourAgo,
    ).length;
  }

  return stats;
}

export function useActivityManagement(filters?: ActivityFilters) {
  const activitiesQuery = useActivities(filters);
  const stats = useActivityStats();

  return {
    activities: activitiesQuery.data ?? [],
    isLoading: activitiesQuery.isLoading,
    isError: activitiesQuery.isError,
    error: activitiesQuery.error,
    refetch: activitiesQuery.refetch,
    stats,
  };
}
