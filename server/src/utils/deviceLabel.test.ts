import { describe, expect, it } from "vitest";
import { deviceLabel } from "./deviceLabel";

describe("deviceLabel", () => {
  it("names the browser and system", () => {
    expect(
      deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"),
    ).toBe("Chrome on Windows");
  });

  it("never throws on a missing agent", () => {
    expect(typeof deviceLabel(undefined)).toBe("string");
    expect(deviceLabel("").length).toBeGreaterThan(0);
  });
});
