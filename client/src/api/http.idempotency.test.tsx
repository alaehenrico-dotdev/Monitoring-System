import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http } from "./http";
import { addRoleEntry } from "./roleEntries";

const fetchMock = vi.fn();
const keys = () => fetchMock.mock.calls.map(([, init]) => (init as { headers: Record<string, string> }).headers["Idempotency-Key"]);

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("saves that are safe to retry", () => {
  it("covers an auditor's submissions", async () => {
    await http.post("/count-submissions/mine/submit?date=2026-12-01&shift=NIGHT", {});
    expect(keys()[0]).toBeTruthy();
  });

  it("names a production batch by its own id, so a retry after a reload is still the same request", async () => {
    const batch = { location: "ONLINE", productId: 1, quantity: 12.5, date: "2026-12-01", shift: "NIGHT", batchId: "0a1b2c3d-0000-4000-8000-000000000000" } as const;
    await addRoleEntry(batch);
    await addRoleEntry(batch);
    await addRoleEntry({ ...batch, quantity: 13 }); // a corrected amount is a different request
    const [first, retry, corrected] = keys();
    expect(first).toMatch(/^[A-Za-z0-9_-]{8,100}$/); // what the server accepts
    expect(retry).toBe(first);
    expect(corrected).not.toBe(first);
  });
});
