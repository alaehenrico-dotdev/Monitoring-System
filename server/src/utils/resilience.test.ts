import { describe, expect, it } from "vitest";
import { backoffMs, makeBreaker } from "./resilience";

describe("backoffMs", () => {
  it("doubles with each try, up to the cap", () => {
    const most = (attempt: number) => backoffMs(attempt, 100, 1000, () => 1);
    expect([1, 2, 3, 4, 5, 9].map(most)).toEqual([100, 200, 400, 800, 1000, 1000]);
  });

  it("never waits less than half of that", () => {
    expect(backoffMs(3, 100, 1000, () => 0)).toBe(200);
  });
});

describe("makeBreaker", () => {
  function setup() {
    let t = 0;
    const breaker = makeBreaker({ failures: 3, coolMs: 1000 }, () => t);
    return { breaker, wait: (ms: number) => (t += ms) };
  }

  it("opens after enough failures in a row, and says so once", () => {
    const { breaker } = setup();
    expect([breaker.failed(), breaker.failed()]).toEqual([false, false]);
    expect(breaker.allow()).toBe(true);
    expect(breaker.failed()).toBe(true);
    expect(breaker.allow()).toBe(false);
    expect(breaker.failed()).toBe(false);
  });

  it("a success in between starts the count again", () => {
    const { breaker } = setup();
    breaker.failed();
    breaker.failed();
    breaker.succeeded();
    breaker.failed();
    breaker.failed();
    expect(breaker.allow()).toBe(true);
  });

  it("lets one caller test the service after the pause, and closes when that works", () => {
    const { breaker, wait } = setup();
    for (let i = 0; i < 3; i++) breaker.failed();
    wait(1000);
    expect(breaker.allow()).toBe(true);
    expect(breaker.allow()).toBe(false);
    breaker.succeeded();
    expect(breaker.allow()).toBe(true);
  });

  it("stays open for another pause when the test fails", () => {
    const { breaker, wait } = setup();
    for (let i = 0; i < 3; i++) breaker.failed();
    wait(1000);
    breaker.allow();
    breaker.failed();
    wait(999);
    expect(breaker.allow()).toBe(false);
    wait(1);
    expect(breaker.allow()).toBe(true);
  });
});
