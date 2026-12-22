import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * useOnlineStatus can be mounted several times on one page. All consumers
 * should share the same health interval and database probe.
 *
 * These drive subscribe/getSnapshot directly rather than mounting React:
 * useSyncExternalStore is a thin pass-through to exactly these, and the
 * module-level interval is the thing under test.
 */

vi.mock("./http", () => ({ API_URL: "http://localhost:4000" }));

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: "ok" }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("navigator", { onLine: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function loadModule() {
  return await import("./serverHealth");
}

/// Lets the probe's own promise chain settle without advancing the clock.
async function flush() {
  await vi.advanceTimersByTimeAsync(0);
}

describe("the shared health poller", () => {
  it("makes one request per interval no matter how many consumers are mounted", async () => {
    const { subscribeServerHealth, HEALTH_CHECK_INTERVAL_MS } = await loadModule();

    // Five consumers, the way a single page really does mount them.
    const unsubscribes = Array.from({ length: 5 }, () => subscribeServerHealth(() => {}));
    await flush();

    // One immediate check on the first subscribe - not five.
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(HEALTH_CHECK_INTERVAL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(HEALTH_CHECK_INTERVAL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    for (const unsubscribe of unsubscribes) unsubscribe();
  });

  it("starts polling on the first subscriber and stops on the last", async () => {
    const { subscribeServerHealth, HEALTH_CHECK_INTERVAL_MS } = await loadModule();

    const first = subscribeServerHealth(() => {});
    const second = subscribeServerHealth(() => {});
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    first();
    // Still one subscriber, so the interval keeps running.
    await vi.advanceTimersByTimeAsync(HEALTH_CHECK_INTERVAL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    second();
    // Last one gone - nothing should poll any more.
    await vi.advanceTimersByTimeAsync(HEALTH_CHECK_INTERVAL_MS * 3);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("re-checks immediately when the browser reports going online", async () => {
    const { subscribeServerHealth } = await loadModule();
    const unsubscribe = subscribeServerHealth(() => {});
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event("online"));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    unsubscribe();
  });

  it("publishes a snapshot consumers can read, and counts reconnects", async () => {
    const { subscribeServerHealth, getServerHealthSnapshot, HEALTH_CHECK_INTERVAL_MS } = await loadModule();

    // Not known either way before anything has asked.
    expect(getServerHealthSnapshot().reachable).toBeNull();

    const unsubscribe = subscribeServerHealth(() => {});
    await flush();
    // The first answer is not a reconnect: pages would load everything twice.
    expect(getServerHealthSnapshot()).toEqual({ reachable: true, reconnects: 0 });

    // Server goes away...
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    await vi.advanceTimersByTimeAsync(HEALTH_CHECK_INTERVAL_MS);
    expect(getServerHealthSnapshot()).toEqual({ reachable: false, reconnects: 0 });

    // ...and comes back: one more reconnect, not one per successful poll.
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    await vi.advanceTimersByTimeAsync(HEALTH_CHECK_INTERVAL_MS);
    expect(getServerHealthSnapshot()).toEqual({ reachable: true, reconnects: 1 });

    await vi.advanceTimersByTimeAsync(HEALTH_CHECK_INTERVAL_MS);
    expect(getServerHealthSnapshot()).toEqual({ reachable: true, reconnects: 1 });

    unsubscribe();
  });

  it("notifies subscribers only when the value actually changes", async () => {
    const { subscribeServerHealth, HEALTH_CHECK_INTERVAL_MS } = await loadModule();
    const listener = vi.fn();
    const unsubscribe = subscribeServerHealth(listener);

    await flush();
    expect(listener).toHaveBeenCalledTimes(1); // null -> reachable

    // Three more successful polls: same value, so no re-render churn.
    await vi.advanceTimersByTimeAsync(HEALTH_CHECK_INTERVAL_MS * 3);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
  });
});
