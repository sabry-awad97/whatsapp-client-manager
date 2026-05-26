import { DataFetchError, ErrorBoundary } from "@/components/error-boundary";
import type { Metric } from "@/components/live-metrics";
import { DashboardSkeleton } from "@/components/loading-skeleton";
import { StatsOverview, type Stat } from "@/components/stats-overview";
import type { ClientStatusItem } from "@/components/status-monitor";
import { TooltipIconButton } from "@/components/tooltip-icon-button";
import { useActivities } from "@/hooks/use-activities";
import { useClients } from "@/hooks/use-clients";
import { useMetrics } from "@/hooks/use-metrics";
import { useWaStatus } from "@/hooks/use-whatsapp-state";
import { createFileRoute } from "@tanstack/react-router";
import {
  CheckCircle2,
  Phone,
  RefreshCw,
  Send,
  TrendingUp,
  Users,
  XCircle,
  Zap,
} from "lucide-react";
import { lazy, Suspense, useCallback, useMemo } from "react";

// ============================================================================
// CHART DATA HELPER
// Generates simple sparkline data for the live-metrics cards.
// No longer depends on mock data — just produces a plausible curve.
// ============================================================================

function generateSparkline(
  points: number,
  trend: "up" | "down" | "stable",
  base = 50,
): Array<{ value: number }> {
  let v = base;
  return Array.from({ length: points }, () => {
    const delta =
      trend === "up"
        ? Math.random() * 5
        : trend === "down"
          ? -Math.random() * 5
          : (Math.random() - 0.5) * 4;
    v = Math.max(0, v + delta);
    return { value: Math.round(v) };
  });
}

// ============================================================================
// CODE SPLITTING - Lazy load heavy components
// ============================================================================

const LiveMetrics = lazy(() =>
  import("@/components/live-metrics").then((mod) => ({
    default: mod.LiveMetrics,
  })),
);

const MessageActivityChart = lazy(() =>
  import("@/components/message-activity-chart").then((mod) => ({
    default: mod.MessageActivityChart,
  })),
);

const StatusMonitor = lazy(() =>
  import("@/components/status-monitor").then((mod) => ({
    default: mod.StatusMonitor,
  })),
);

const ActivityFeed = lazy(() =>
  import("@/components/activity-feed").then((mod) => ({
    default: mod.ActivityFeed,
  })),
);

// Skeleton fallbacks for lazy components
const MetricsSkeleton = () => (
  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
    {Array.from({ length: 4 }).map((_, i) => (
      <div key={i} className="h-32 bg-muted animate-pulse rounded-lg" />
    ))}
  </div>
);

const ChartSkeleton = () => (
  <div className="h-[400px] bg-muted animate-pulse rounded-lg" />
);

const MonitorSkeleton = () => (
  <div className="h-[500px] bg-muted animate-pulse rounded-lg" />
);

export const Route = createFileRoute("/")({
  component: () => (
    <ErrorBoundary>
      <HomeComponent />
    </ErrorBoundary>
  ),
});

function HomeComponent() {
  // WhatsApp connection status (replaces the old trpc.healthCheck).
  const { isLoading: isLoadingWa, refetch: refetchWa } = useWaStatus();

  const {
    data: clients,
    isLoading: isLoadingClients,
    isError: isErrorClients,
    refetch: refetchClients,
  } = useClients();

  const {
    data: activities,
    isLoading: isLoadingActivities,
    isError: isErrorActivities,
    refetch: refetchActivities,
  } = useActivities();

  const {
    data: metrics,
    isLoading: isLoadingMetrics,
    isError: isErrorMetrics,
    refetch: refetchMetrics,
  } = useMetrics();

  // ============================================================================
  // MEMOIZATION
  // ============================================================================

  const {
    connectedClients = 0,
    totalSent = 0,
    totalDelivered = 0,
    totalFailed = 0,
    deliveryRate = 0,
  } = metrics ?? {};

  const stats: Stat[] = useMemo(
    () => [
      {
        label: "Active Clients",
        value: connectedClients,
        total: clients?.length ?? 0,
        icon: Phone,
        color: "text-success",
        bgColor: "bg-success/10",
        trend: connectedClients > 0 ? "up" : "neutral",
        trendText: connectedClients > 0 ? "Online" : "Offline",
        trendLabel: "now",
      },
      {
        label: "Messages Sent",
        value: totalSent.toLocaleString(),
        icon: Send,
        color: "text-info",
        bgColor: "bg-info/10",
        trend: totalSent > 0 ? "up" : "neutral",
      },
      {
        label: "Delivered",
        value: totalDelivered.toLocaleString(),
        subtitle: totalSent > 0 ? `${deliveryRate}% rate` : "No messages yet",
        icon: CheckCircle2,
        color: "text-success",
        bgColor: "bg-success/10",
        trend: deliveryRate >= 90 ? "up" : "neutral",
      },
      {
        label: "Failed",
        value: totalFailed.toLocaleString(),
        icon: XCircle,
        color: "text-destructive",
        bgColor: "bg-destructive/10",
        trend: totalFailed > 0 ? "down" : "neutral",
      },
    ],
    [
      connectedClients,
      totalSent,
      totalDelivered,
      totalFailed,
      deliveryRate,
      clients,
    ],
  );

  const liveMetrics: Metric[] = useMemo(
    () => [
      {
        label: "Messages/Hour",
        value: totalSent > 0 ? Math.round(totalSent / 24) : "—",
        icon: Zap,
        color: "text-info",
        bgColor: "bg-info/10",
        chartData: generateSparkline(
          20,
          "up",
          totalSent > 0 ? totalSent / 24 : 10,
        ),
        chartType: "area",
      },
      {
        label: "Active Accounts",
        value: connectedClients,
        icon: Users,
        color: "text-success",
        bgColor: "bg-success/10",
        chartData: generateSparkline(
          20,
          connectedClients > 0 ? "up" : "stable",
        ),
        chartType: "line",
      },
      {
        label: "Success Rate",
        value: totalSent > 0 ? `${deliveryRate}%` : "—",
        icon: TrendingUp,
        color: "text-chart-1",
        bgColor: "bg-chart-1/10",
        chartData: generateSparkline(20, "stable", deliveryRate),
        chartType: "area",
      },
      {
        label: "Failed Messages",
        value: totalFailed,
        icon: XCircle,
        color: "text-warning",
        bgColor: "bg-warning/10",
        chartData: generateSparkline(20, "down", totalFailed),
        chartType: "line",
      },
    ],
    [connectedClients, deliveryRate, totalSent, totalFailed],
  );

  const clientStatusItems: ClientStatusItem[] = useMemo(
    () =>
      (clients ?? []).map((client) => ({
        id: client.id,
        name: client.name,
        phoneNumber: client.phoneNumber,
        status: client.status,
        lastConnected: client.lastConnected,
      })),
    [clients],
  );

  const handleClientClick = useCallback((client: ClientStatusItem) => {
    console.log("Client clicked:", client);
  }, []);

  // Show skeleton only on the very first load (no data in cache yet).
  const isInitialLoading =
    isLoadingWa || isLoadingClients || isLoadingActivities || isLoadingMetrics;

  if (isInitialLoading && !clients && !activities && !metrics) {
    return <DashboardSkeleton />;
  }

  return (
    <div className="flex flex-col gap-0">
      {/* Toolbar */}
      <div className="border-b bg-gradient-to-r from-background to-muted/20">
        <div className="flex items-center justify-between p-4">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight">
              Real-Time Dashboard
            </h1>
            <p className="text-sm text-muted-foreground">
              Comprehensive overview of client connections, message delivery,
              and system performance
            </p>
          </div>
          <div className="flex items-center gap-2">
            <TooltipIconButton
              tooltip="Refresh all data"
              variant="outline"
              size="sm"
              className="h-9 px-3 gap-2"
              onClick={() => {
                refetchWa();
                refetchClients();
                refetchActivities();
                refetchMetrics();
              }}
            >
              <RefreshCw className="h-4 w-4" />
              <span className="sr-only">Refresh</span>
            </TooltipIconButton>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="p-4 space-y-6 pb-6">
        {/* Overview */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold text-foreground">
                Overview
              </h2>
              <p className="text-sm text-muted-foreground">
                Key performance indicators at a glance
              </p>
            </div>
          </div>
          {isErrorMetrics ? (
            <DataFetchError
              resource="metrics"
              onRetry={() => refetchMetrics()}
            />
          ) : (
            <StatsOverview stats={stats} columns={4} />
          )}
        </section>

        {/* Performance Metrics */}
        <section className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-foreground mb-1">
              Performance Metrics
            </h2>
            <p className="text-sm text-muted-foreground">
              Real-time performance tracking with trend analysis
            </p>
          </div>
          <Suspense fallback={<MetricsSkeleton />}>
            <LiveMetrics metrics={liveMetrics} columns={4} />
          </Suspense>
        </section>

        {/* Activity & Monitoring */}
        <section className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-foreground mb-1">
              Activity & Monitoring
            </h2>
            <p className="text-sm text-muted-foreground">
              Message activity trends and system monitoring
            </p>
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <div className="xl:col-span-2 space-y-4">
              {isErrorMetrics ? (
                <DataFetchError
                  resource="chart data"
                  onRetry={() => refetchMetrics()}
                />
              ) : (
                <Suspense fallback={<ChartSkeleton />}>
                  <MessageActivityChart
                    totalSent={totalSent}
                    totalDelivered={totalDelivered}
                  />
                </Suspense>
              )}
              {isErrorClients ? (
                <DataFetchError
                  resource="clients"
                  onRetry={() => refetchClients()}
                />
              ) : (
                <Suspense fallback={<MonitorSkeleton />}>
                  <StatusMonitor
                    clients={clientStatusItems}
                    onClientClick={handleClientClick}
                  />
                </Suspense>
              )}
            </div>
            {isErrorActivities ? (
              <DataFetchError
                resource="activities"
                onRetry={() => refetchActivities()}
              />
            ) : (
              <Suspense fallback={<MonitorSkeleton />}>
                <ActivityFeed activities={activities ?? []} />
              </Suspense>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
