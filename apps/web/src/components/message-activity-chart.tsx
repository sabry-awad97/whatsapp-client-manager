/**
 * MessageActivityChart — 24-hour sent/delivered area chart.
 *
 * Data source: the live message cache from `useMessages`.
 * Each incoming `whatsapp:message` event triggers a cache write in
 * `useMessageEventSubscription` (mounted in __root.tsx), which invalidates
 * the messages query, which causes this component to re-derive its buckets
 * and re-render — no polling, no fake data.
 *
 * Bucket strategy: 24 one-hour slots ending at the current minute.
 * Messages are counted into the slot that matches their `sentAt` hour.
 * The current (rightmost) slot grows in real-time as messages arrive.
 */

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { useMessages } from "@/hooks/use-messages";
import { cn } from "@/lib/utils";
import { Activity } from "lucide-react";
import { useMemo } from "react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";

// ---- Types ---------------------------------------------------------------

interface Bucket {
  time: string; // "HH:00"
  sent: number;
  delivered: number;
}

// ---- Helpers -------------------------------------------------------------

/** Build 24 hourly buckets ending at the current hour. */
function buildBuckets(now: Date): Bucket[] {
  return Array.from({ length: 24 }, (_, i) => {
    const d = new Date(now);
    d.setHours(now.getHours() - (23 - i), 0, 0, 0);
    return {
      time: d.getHours().toString().padStart(2, "0") + ":00",
      sent: 0,
      delivered: 0,
    };
  });
}

/** Return the bucket index (0-23) for a given timestamp relative to `now`. */
function bucketIndex(ts: Date, now: Date): number {
  const diffMs = now.getTime() - ts.getTime();
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  // diffHours === 0 → current hour → bucket 23
  // diffHours === 23 → oldest hour → bucket 0
  if (diffHours < 0 || diffHours > 23) return -1;
  return 23 - diffHours;
}

// ---- Component -----------------------------------------------------------

interface MessageActivityChartProps {
  /** Passed from the parent for API compatibility; not used for rendering. */
  totalSent?: number;
  totalDelivered?: number;
  className?: string;
}

export function MessageActivityChart({ className }: MessageActivityChartProps) {
  // Pull the full unfiltered message list from the live cache.
  // This query is invalidated by useMessageEventSubscription on every
  // incoming message, so the chart updates in real-time.
  const { data: messages = [] } = useMessages();

  const chartData = useMemo<Bucket[]>(() => {
    const now = new Date();
    const buckets = buildBuckets(now);

    for (const msg of messages) {
      const idx = bucketIndex(msg.sentAt, now);
      if (idx === -1) continue;

      if (msg.fromMe) {
        buckets[idx].sent += 1;
      } else {
        // Incoming messages count as "delivered" from our perspective.
        buckets[idx].delivered += 1;
      }

      // A message with status delivered/read also increments delivered.
      if (msg.fromMe && (msg.status === "delivered" || msg.status === "read")) {
        buckets[idx].delivered += 1;
      }
    }

    return buckets;
  }, [messages]);

  const totalSent = chartData.reduce((s, b) => s + b.sent, 0);
  const totalDelivered = chartData.reduce((s, b) => s + b.delivered, 0);

  return (
    <Card className={cn("shadow-sm", className)}>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base flex items-center gap-2">
            <Activity className="h-4 w-4 text-primary" />
            Message Activity (24h)
          </CardTitle>
          <div className="flex items-center gap-4 text-xs text-muted-foreground">
            <span>
              <span className="font-semibold text-foreground">{totalSent}</span>{" "}
              sent
            </span>
            <span>
              <span className="font-semibold text-foreground">
                {totalDelivered}
              </span>{" "}
              delivered
            </span>
          </div>
        </div>
      </CardHeader>
      <CardContent className="pt-0">
        <ChartContainer
          config={{
            sent: {
              label: "Sent",
              theme: {
                light: "oklch(0.646 0.222 41.116)",
                dark: "oklch(0.828 0.189 84.429)",
              },
            },
            delivered: {
              label: "Delivered",
              theme: {
                light: "oklch(0.488 0.243 264.376)",
                dark: "oklch(0.696 0.17 162.48)",
              },
            },
          }}
          className="h-[300px] w-full"
        >
          <AreaChart data={chartData}>
            <defs>
              <linearGradient id="colorSent" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="5%"
                  stopColor="var(--color-sent)"
                  stopOpacity={0.3}
                />
                <stop
                  offset="95%"
                  stopColor="var(--color-sent)"
                  stopOpacity={0}
                />
              </linearGradient>
              <linearGradient id="colorDelivered" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="5%"
                  stopColor="var(--color-delivered)"
                  stopOpacity={0.3}
                />
                <stop
                  offset="95%"
                  stopColor="var(--color-delivered)"
                  stopOpacity={0}
                />
              </linearGradient>
            </defs>
            <CartesianGrid
              strokeDasharray="3 3"
              stroke="hsl(var(--border))"
              opacity={0.3}
            />
            <XAxis
              dataKey="time"
              stroke="hsl(var(--muted-foreground))"
              fontSize={12}
              tickLine={false}
              axisLine={false}
              // Show every 4th label to avoid crowding.
              interval={3}
            />
            <YAxis
              stroke="hsl(var(--muted-foreground))"
              fontSize={12}
              tickLine={false}
              axisLine={false}
              allowDecimals={false}
              width={28}
            />
            <ChartTooltip content={<ChartTooltipContent />} />
            <Area
              type="monotone"
              dataKey="sent"
              stroke="var(--color-sent)"
              fillOpacity={1}
              fill="url(#colorSent)"
              strokeWidth={2}
              isAnimationActive={false}
            />
            <Area
              type="monotone"
              dataKey="delivered"
              stroke="var(--color-delivered)"
              fillOpacity={1}
              fill="url(#colorDelivered)"
              strokeWidth={2}
              isAnimationActive={false}
            />
          </AreaChart>
        </ChartContainer>

        {/* Legend */}
        <div className="flex items-center justify-center gap-8 mt-6 pt-4 border-t">
          <div className="flex items-center gap-2.5">
            <div className="h-3.5 w-3.5 rounded-full shadow-sm bg-[oklch(0.646_0.222_41.116)] dark:bg-[oklch(0.828_0.189_84.429)]" />
            <span className="text-sm font-medium text-foreground">Sent</span>
          </div>
          <div className="flex items-center gap-2.5">
            <div className="h-3.5 w-3.5 rounded-full shadow-sm bg-[oklch(0.488_0.243_264.376)] dark:bg-[oklch(0.696_0.17_162.48)]" />
            <span className="text-sm font-medium text-foreground">
              Delivered
            </span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
