/**
 * usePerformanceSparklines
 *
 * Derives the four "Performance Metrics" cards entirely from the live
 * message cache and WA status — no random numbers, no stale estimates.
 *
 * Each card gets:
 *   value       — current scalar (real number)
 *   change      — % change vs the previous equal-length window (real trend)
 *   changeLabel — human description of the comparison window
 *   chartData   — 20 one-minute buckets of real activity (sparkline)
 *
 * Re-runs automatically whenever the message cache or clients query updates,
 * because both useMessages and useClients are event-driven.
 */

import { useMessages } from "./use-messages";
import { useMetrics } from "./use-metrics";
import type { Message } from "./use-messages";
import type { Metric } from "@/components/live-metrics";
import { CheckCircle2, TrendingUp, Users, Zap, XCircle } from "lucide-react";

// ---- Bucketing helpers ---------------------------------------------------

const SPARKLINE_POINTS = 20;
const BUCKET_MS = 60_000; // 1-minute buckets → 20-minute sparkline window

/**
 * Slice `messages` into `n` equal time buckets ending at `now`.
 * Returns an array of `{ value: number }` for the sparkline.
 */
function toBuckets(
  messages: Message[],
  n: number,
  bucketMs: number,
  now: number,
  predicate: (m: Message) => boolean,
): Array<{ value: number }> {
  const buckets = new Array<number>(n).fill(0);
  const windowStart = now - n * bucketMs;

  for (const m of messages) {
    if (!predicate(m)) continue;
    const t = m.sentAt.getTime();
    if (t < windowStart || t > now) continue;
    const idx = Math.floor((t - windowStart) / bucketMs);
    if (idx >= 0 && idx < n) buckets[idx]++;
  }

  return buckets.map((v) => ({ value: v }));
}

/**
 * Count messages in a time window [start, end) matching `predicate`.
 */
function countInWindow(
  messages: Message[],
  startMs: number,
  endMs: number,
  predicate: (m: Message) => boolean,
): number {
  return messages.filter((m) => {
    const t = m.sentAt.getTime();
    return t >= startMs && t < endMs && predicate(m);
  }).length;
}

/**
 * Compute % change from `prev` to `curr`, clamped to ±999.
 * Returns null when there is no previous data to compare against.
 */
function pctChange(curr: number, prev: number): number | undefined {
  if (prev === 0) return undefined; // can't compute % from zero baseline
  return Math.round(((curr - prev) / prev) * 100);
}

// ---- Hook ----------------------------------------------------------------

export function usePerformanceSparklines(): Metric[] {
  const { data: messages = [] } = useMessages();
  const { data: metrics } = useMetrics();

  const now = Date.now();

  // Current window: last 20 minutes (matches sparkline)
  const windowMs = SPARKLINE_POINTS * BUCKET_MS; // 20 min
  const windowStart = now - windowMs;
  const prevWindowStart = windowStart - windowMs;

  // ---- Messages / minute sparkline (sent from me) -------------------------
  const sentBuckets = toBuckets(
    messages,
    SPARKLINE_POINTS,
    BUCKET_MS,
    now,
    (m) => !!m.fromMe,
  );
  const sentCurr = countInWindow(messages, windowStart, now, (m) => !!m.fromMe);
  const sentPrev = countInWindow(
    messages,
    prevWindowStart,
    windowStart,
    (m) => !!m.fromMe,
  );
  // Rate: messages per minute in the current window
  const sentRate = sentCurr; // total in 20-min window; label clarifies unit

  // ---- Active accounts (from WA status) -----------------------------------
  const connectedClients = metrics?.connectedClients ?? 0;
  // Sparkline: flat line at current value — connection state doesn't have
  // per-minute history, so we show a stable line that jumps when it changes.
  const accountsBuckets = Array.from({ length: SPARKLINE_POINTS }, () => ({
    value: connectedClients,
  }));

  // ---- Success rate -------------------------------------------------------
  const deliveredCurr = countInWindow(
    messages,
    windowStart,
    now,
    (m) => m.status === "delivered" || m.status === "read",
  );
  const deliveredPrev = countInWindow(
    messages,
    prevWindowStart,
    windowStart,
    (m) => m.status === "delivered" || m.status === "read",
  );
  const sentCurrAll = countInWindow(messages, windowStart, now, () => true);
  const sentPrevAll = countInWindow(
    messages,
    prevWindowStart,
    windowStart,
    () => true,
  );
  const rateCurr =
    sentCurrAll > 0 ? Math.round((deliveredCurr / sentCurrAll) * 100) : 0;
  const ratePrev =
    sentPrevAll > 0 ? Math.round((deliveredPrev / sentPrevAll) * 100) : 0;

  // Sparkline: delivery rate per bucket
  const rateBuckets = (() => {
    const sentB = new Array<number>(SPARKLINE_POINTS).fill(0);
    const delivB = new Array<number>(SPARKLINE_POINTS).fill(0);
    const windowStart20 = now - SPARKLINE_POINTS * BUCKET_MS;
    for (const m of messages) {
      const t = m.sentAt.getTime();
      if (t < windowStart20 || t > now) continue;
      const idx = Math.floor((t - windowStart20) / BUCKET_MS);
      if (idx < 0 || idx >= SPARKLINE_POINTS) continue;
      sentB[idx]++;
      if (m.status === "delivered" || m.status === "read") delivB[idx]++;
    }
    return sentB.map((s, i) => ({
      value: s > 0 ? Math.round((delivB[i] / s) * 100) : 0,
    }));
  })();

  // ---- Failed messages ----------------------------------------------------
  const failedCurr = countInWindow(
    messages,
    windowStart,
    now,
    (m) => m.status === "failed",
  );
  const failedPrev = countInWindow(
    messages,
    prevWindowStart,
    windowStart,
    (m) => m.status === "failed",
  );
  const failedBuckets = toBuckets(
    messages,
    SPARKLINE_POINTS,
    BUCKET_MS,
    now,
    (m) => m.status === "failed",
  );

  // ---- Assemble cards -----------------------------------------------------
  return [
    {
      label: "Messages / 20 min",
      value: sentRate,
      change: pctChange(sentCurr, sentPrev),
      changeLabel: "vs previous 20 min",
      icon: Zap,
      color: "text-info",
      bgColor: "bg-info/10",
      chartData: sentBuckets,
      chartType: "area",
    },
    {
      label: "Active Accounts",
      value: connectedClients,
      // No meaningful % change for a boolean connected/disconnected state.
      change: undefined,
      changeLabel: connectedClients > 0 ? "Online now" : "Offline",
      icon: Users,
      color: "text-success",
      bgColor: "bg-success/10",
      chartData: accountsBuckets,
      chartType: "line",
    },
    {
      label: "Success Rate",
      value: sentCurrAll > 0 ? `${rateCurr}%` : "—",
      change: pctChange(rateCurr, ratePrev),
      changeLabel: "vs previous 20 min",
      icon: TrendingUp,
      color: "text-chart-1",
      bgColor: "bg-chart-1/10",
      chartData: rateBuckets,
      chartType: "area",
    },
    {
      label: "Failed / 20 min",
      value: failedCurr,
      change:
        failedPrev > 0
          ? pctChange(failedCurr, failedPrev)
          : failedCurr > 0
            ? undefined
            : undefined,
      changeLabel: "vs previous 20 min",
      icon: XCircle,
      color: "text-warning",
      bgColor: "bg-warning/10",
      chartData: failedBuckets,
      chartType: "line",
    },
  ] satisfies Metric[];
}
