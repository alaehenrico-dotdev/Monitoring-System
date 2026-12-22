/// Counts of what the API is doing, kept in memory for the last hour (one process serves the app, and
/// losing them on a restart is fine). They feed two things: an alert to the admins when requests
/// start failing, and one summary line an hour in the log (startMetricsLog).

interface Minute {
  at: number;
  requests: number;
  errors: number;
  durations: number[];
}

const MINUTE_MS = 60_000;
const KEEP_MINUTES = 60;
/// Durations kept per minute: enough for a percentile, and a flood cannot grow the memory.
const SAMPLES_PER_MINUTE = 500;

let minutes: Minute[] = [];
let slowest: { route: string; ms: number } | null = null;

/// 502 is Google or another outside service failing (see drive.controller.ts), not this server.
const isServerError = (status: number) => status >= 500 && status !== 502;

export function recordRequest(route: string, status: number, durationMs: number, now = Date.now()): void {
  const at = Math.floor(now / MINUTE_MS);
  let minute = minutes[minutes.length - 1];
  if (!minute || minute.at !== at) {
    minute = { at, requests: 0, errors: 0, durations: [] };
    minutes.push(minute);
    minutes = minutes.filter((m) => m.at > at - KEEP_MINUTES);
  }
  minute.requests += 1;
  if (isServerError(status)) minute.errors += 1;
  if (minute.durations.length < SAMPLES_PER_MINUTE) minute.durations.push(durationMs);
  if (!slowest || durationMs > slowest.ms) slowest = { route, ms: Math.round(durationMs) };
}

export function serverErrorsInLast(windowMinutes: number, now = Date.now()): number {
  const from = Math.floor(now / MINUTE_MS) - windowMinutes;
  return minutes.filter((m) => m.at > from).reduce((n, m) => n + m.errors, 0);
}

/// The last hour in a few figures, or null when nothing was asked of the server.
export function hourSummary(now = Date.now()) {
  const from = Math.floor(now / MINUTE_MS) - KEEP_MINUTES;
  const recent = minutes.filter((m) => m.at > from);
  const requests = recent.reduce((n, m) => n + m.requests, 0);
  if (requests === 0) return null;
  const sorted = recent.flatMap((m) => m.durations).sort((a, b) => a - b);
  const percentile = (p: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]);
  return {
    requests,
    serverErrors: recent.reduce((n, m) => n + m.errors, 0),
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    slowest,
    memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
  };
}

/// One "metrics" line an hour, so `pm2 logs` shows how busy, slow and healthy the server has been.
export function startMetricsLog(): () => void {
  const timer = setInterval(() => {
    const summary = hourSummary();
    slowest = null;
    // eslint-disable-next-line no-console -- structured log line, like the access log
    if (summary) console.log(JSON.stringify({ level: "info", event: "metrics", ...summary }));
  }, 60 * MINUTE_MS);
  timer.unref();
  return () => clearInterval(timer);
}

/// Test hook.
export function resetMetrics(): void {
  minutes = [];
  slowest = null;
}
