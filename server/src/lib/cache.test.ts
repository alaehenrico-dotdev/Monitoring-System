import { describe, expect, it, vi } from "vitest";
import { getOrSet, invalidate, invalidateAll, invalidatePrefix } from "./cache";

describe("cache invalidation", () => {
  it("serves a cached value until it is invalidated, then refetches", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce("a").mockResolvedValueOnce("b");
    expect(await getOrSet("k1", 60_000, fetcher)).toBe("a");
    expect(await getOrSet("k1", 60_000, fetcher)).toBe("a");
    invalidate("k1");
    expect(await getOrSet("k1", 60_000, fetcher)).toBe("b");
  });

  it("invalidatePrefix drops only matching keys", async () => {
    await getOrSet("days-of-stock:2026-10-12", 60_000, async () => 1);
    await getOrSet("user-status:1", 60_000, async () => 2);
    invalidatePrefix("days-of-stock:");
    expect(await getOrSet("days-of-stock:2026-10-12", 60_000, async () => 10)).toBe(10);
    expect(await getOrSet("user-status:1", 60_000, async () => 20)).toBe(2);
  });

  it("shares one fetch between callers that miss at the same moment", async () => {
    const fetcher = vi.fn(async () => 7);
    expect(await Promise.all([getOrSet("shared", 60_000, fetcher), getOrSet("shared", 60_000, fetcher)])).toEqual([7, 7]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("does not cache, or hand out, a value whose fetch began before the invalidation", async () => {
    let finishOld!: (v: string) => void;
    const old = getOrSet("race", 60_000, () => new Promise<string>((r) => (finishOld = r)));
    invalidate("race"); // the write lands while the old read is still running
    const fresh = vi.fn(async () => "new");
    expect(await getOrSet("race", 60_000, fresh)).toBe("new");
    finishOld("old");
    expect(await old).toBe("old"); // whoever asked before the write keeps their answer
    expect(await getOrSet("race", 60_000, fresh)).toBe("new");
    expect(fresh).toHaveBeenCalledTimes(1);
  });

  it("does not remember a failed fetch", async () => {
    await expect(getOrSet("fails", 60_000, () => Promise.reject(new Error("db down")))).rejects.toThrow("db down");
    const throwsAtOnce = () => {
      throw new Error("bad call");
    };
    await expect(getOrSet("fails", 60_000, throwsAtOnce)).rejects.toThrow("bad call");
    expect(await getOrSet("fails", 60_000, async () => "ok")).toBe("ok");
  });

  it("invalidateAll drops everything", async () => {
    await getOrSet("x", 60_000, async () => 1);
    await getOrSet("y", 60_000, async () => 2);
    invalidateAll();
    expect(await getOrSet("x", 60_000, async () => 10)).toBe(10);
    expect(await getOrSet("y", 60_000, async () => 20)).toBe(20);
  });
});
