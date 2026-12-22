import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http } from "./http";

const answer = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("asking again for a read", () => {
  it("gets through a restart of the server or a dropped connection", async () => {
    fetchMock.mockResolvedValueOnce(answer(502)).mockResolvedValueOnce(answer(200, { ok: 1 }));
    expect(await http.get("/products")).toEqual({ ok: 1 });
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(answer(200, { ok: 2 }));
    expect(await http.get("/products")).toEqual({ ok: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("asks only once more, then reports the failure", async () => {
    fetchMock.mockImplementation(async () => answer(503, { error: "The database is unavailable" }));
    await expect(http.get("/products")).rejects.toThrow("The database is unavailable");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("never repeats a save, a refusal or a crash", async () => {
    fetchMock.mockImplementation(async () => answer(503));
    await expect(http.put("/online-stock/1", {})).rejects.toThrow();
    fetchMock.mockImplementation(async () => answer(403));
    await expect(http.get("/products")).rejects.toThrow();
    fetchMock.mockImplementation(async () => answer(500));
    await expect(http.get("/products")).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
