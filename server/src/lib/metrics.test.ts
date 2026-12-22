import { beforeEach, describe, expect, it } from "vitest";
import { hourSummary, recordRequest, resetMetrics, serverErrorsInLast } from "./metrics";

const T0 = Date.UTC(2026, 11, 22, 8, 0, 0);
const MIN = 60_000;
beforeEach(resetMetrics);

describe("metrics", () => {
  it("counts server errors, but not refusals or an outside service failing", () => {
    for (const status of [200, 400, 409, 500, 502, 503]) recordRequest("GET /x", status, 5, T0);
    expect(serverErrorsInLast(15, T0)).toBe(2);
  });

  it("forgets errors once they are older than the window", () => {
    recordRequest("GET /x", 500, 5, T0);
    expect(serverErrorsInLast(15, T0 + 14 * MIN)).toBe(1);
    expect(serverErrorsInLast(15, T0 + 15 * MIN)).toBe(0);
  });

  it("sums up the last hour", () => {
    recordRequest("GET /old", 500, 9_000, T0 - 61 * MIN);
    resetMetrics();
    for (let i = 1; i <= 100; i++) recordRequest(i === 100 ? "PUT /slow" : "GET /x", i === 1 ? 500 : 200, i, T0 + i * 1000);
    expect(hourSummary(T0 + 2 * MIN)).toMatchObject({ requests: 100, serverErrors: 1, p50Ms: 51, p95Ms: 96, slowest: { route: "PUT /slow", ms: 100 } });
  });

  it("has nothing to say when nothing was asked", () => {
    expect(hourSummary(T0)).toBeNull();
    recordRequest("GET /x", 200, 5, T0);
    expect(hourSummary(T0 + 61 * MIN)).toBeNull();
  });
});
