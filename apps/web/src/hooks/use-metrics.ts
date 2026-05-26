/**
 * Metrics hooks — derived synchronously from useClients.
 *
 * The old implementation wrapped calculateMetrics in a second useQuery with
 * a static key ["metrics","summary"]. That query never re-ran when clients
 * changed because TanStack Query had no way to know the closure captured
 * stale data. staleTime: 30_000 made it worse.
 *
 * Fix: compute metrics synchronously inside the hook body. No intermediate
 * query cache layer — metrics are always exactly as fresh as the clients
 * query they derive from.
 */

import { useClients } from "./use-clients";
import { useMessages } from "./use-messages";
import type { MockClient } from "./use-clients";

// ============================================================================
// TYPES
// ============================================================================

export interface MockMetrics {
  totalSent: number;
  totalDelivered: number;
  totalFailed: number;
  deliveryRate: number;
  connectedClients: number;
  totalClients: number;
}

export interface PerformanceMetrics {
  messagesPerHour: number;
  averageDeliveryTime: number;
  successRate: number;
  activeClientsPercentage: number;
  avgMessagesPerClient: number;
}

export interface TrendMetrics {
  sentTrend: "up" | "down" | "stable";
  deliveryRateTrend: "up" | "down" | "stable";
  clientsTrend: "up" | "down" | "stable";
  trendPercentage: number;
}

// ============================================================================
// QUERY KEYS  (kept for external consumers)
// ============================================================================

export const metricsKeys = {
  all: ["metrics"] as const,
  summary: () => [...metricsKeys.all, "summary"] as const,
  client: (clientId?: string) =>
    [...metricsKeys.all, "client", clientId] as const,
  performance: () => [...metricsKeys.all, "performance"] as const,
  trends: () => [...metricsKeys.all, "trends"] as const,
};

// ============================================================================
// PURE CALCULATIONS
// ============================================================================

function calculateMetrics(clients: MockClient[]): MockMetrics {
  const connectedClients = clients.filter(
    (c) => c.status === "connected",
  ).length;
  const totalSent = clients.reduce((sum, c) => sum + c.messagesSent, 0);
  const totalDelivered = clients.reduce(
    (sum, c) => sum + c.messagesDelivered,
    0,
  );
  const totalFailed = clients.reduce((sum, c) => sum + c.messagesFailed, 0);
  const deliveryRate =
    totalSent > 0 ? Math.round((totalDelivered / totalSent) * 100) : 0;
  return {
    totalSent,
    totalDelivered,
    totalFailed,
    deliveryRate,
    connectedClients,
    totalClients: clients.length,
  };
}

// ============================================================================
// HOOKS
// ============================================================================

/**
 * Returns live metrics derived directly from the clients query.
 * Matches the { data, isLoading, isError, refetch } shape of useQuery
 * so all call-sites are unchanged.
 */
export function useMetrics() {
  const clientsQuery = useClients();
  return {
    data: clientsQuery.data ? calculateMetrics(clientsQuery.data) : null,
    isLoading: clientsQuery.isLoading,
    isError: clientsQuery.isError,
    error: clientsQuery.error,
    refetch: clientsQuery.refetch,
  };
}

export function usePerformanceMetrics() {
  const { data: metrics, isLoading, isError } = useMetrics();
  const data: PerformanceMetrics | null = metrics
    ? {
        messagesPerHour: Math.round(metrics.totalSent / 24),
        averageDeliveryTime: 2.5,
        successRate: metrics.deliveryRate,
        activeClientsPercentage:
          metrics.totalClients > 0
            ? Math.round(
                (metrics.connectedClients / metrics.totalClients) * 100,
              )
            : 0,
        avgMessagesPerClient:
          metrics.totalClients > 0
            ? Math.round(metrics.totalSent / metrics.totalClients)
            : 0,
      }
    : null;
  return { data, isLoading, isError };
}

export function useTrendMetrics() {
  const { data: metrics, isLoading, isError } = useMetrics();
  const data: TrendMetrics | null = metrics
    ? {
        sentTrend:
          metrics.connectedClients > metrics.totalClients * 0.5
            ? "up"
            : "stable",
        deliveryRateTrend:
          metrics.deliveryRate >= 95
            ? "up"
            : metrics.deliveryRate >= 90
              ? "stable"
              : "down",
        clientsTrend:
          metrics.connectedClients > metrics.totalClients * 0.6
            ? "up"
            : "stable",
        trendPercentage: Math.round(Math.random() * 20 + 5),
      }
    : null;
  return { data, isLoading, isError };
}

export function useClientMetrics(clientId?: string) {
  const clientsQuery = useClients();
  const { data: messages } = useMessages({ clientId });
  const data = (() => {
    if (!clientsQuery.data || !clientId) return null;
    const client = clientsQuery.data.find((c) => c.id === clientId);
    if (!client) return null;
    return {
      clientId: client.id,
      clientName: client.name,
      status: client.status,
      messagesSent: client.messagesSent,
      messagesDelivered: client.messagesDelivered,
      messagesFailed: client.messagesFailed,
      deliveryRate:
        client.messagesSent > 0
          ? Math.round((client.messagesDelivered / client.messagesSent) * 100)
          : 0,
      totalMessages: messages?.length ?? 0,
      lastConnected: client.lastConnected,
      accountAge: Math.floor(
        (Date.now() - client.createdAt.getTime()) / (1000 * 60 * 60 * 24),
      ),
    };
  })();
  return {
    data,
    isLoading: clientsQuery.isLoading,
    isError: clientsQuery.isError,
  };
}

export function useMetricsManagement() {
  const metricsResult = useMetrics();
  const performanceResult = usePerformanceMetrics();
  const trendsResult = useTrendMetrics();
  return {
    metrics: metricsResult.data,
    isLoadingMetrics: metricsResult.isLoading,
    isErrorMetrics: metricsResult.isError,
    performance: performanceResult.data,
    isLoadingPerformance: performanceResult.isLoading,
    trends: trendsResult.data,
    isLoadingTrends: trendsResult.isLoading,
    refetchMetrics: metricsResult.refetch,
    refetchPerformance: () => {},
    refetchTrends: () => {},
  };
}

/** Alias — metrics are already live, no separate realtime variant needed. */
export const useRealtimeMetrics = useMetrics;

export function useMetricsComparison() {
  const { data: currentMetrics } = useMetrics();
  const previousMetrics = currentMetrics
    ? {
        ...currentMetrics,
        totalSent: Math.round(currentMetrics.totalSent * 0.85),
        totalDelivered: Math.round(currentMetrics.totalDelivered * 0.85),
        connectedClients: Math.max(1, currentMetrics.connectedClients - 1),
      }
    : null;
  const comparison =
    currentMetrics && previousMetrics
      ? {
          sentChange: currentMetrics.totalSent - previousMetrics.totalSent,
          sentChangePercent: Math.round(
            ((currentMetrics.totalSent - previousMetrics.totalSent) /
              previousMetrics.totalSent) *
              100,
          ),
          deliveredChange:
            currentMetrics.totalDelivered - previousMetrics.totalDelivered,
          deliveryRateChange:
            currentMetrics.deliveryRate - previousMetrics.deliveryRate,
          clientsChange:
            currentMetrics.connectedClients - previousMetrics.connectedClients,
        }
      : null;
  return { current: currentMetrics, previous: previousMetrics, comparison };
}
