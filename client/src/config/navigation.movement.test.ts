import { describe, expect, it } from "vitest";
import { defaultGridPageFor, desktopHomeFor, isPhonePage, pagesForRole, phoneHomeFor, phoneNavPages } from "./navigation";

const CASES = [
  ["PRODUCTION", "/production"],
  ["RECEIVING", "/receiving"],
  ["DELIVERY_OUT", "/delivery-out"],
] as const;

describe("the movement roles' pages", () => {
  for (const [role, home] of CASES) {
    it(`${role} sees only its own page and Settings (Production also Critical Stocks), and lands on it everywhere`, () => {
      const extra = role === "PRODUCTION" ? ["/critical-stocks"] : [];
      expect(pagesForRole(role).map((p) => p.to)).toEqual([home, ...extra, "/settings"]);
      expect(phoneNavPages(role).map((p) => p.to)).toEqual([home, "/settings"]);
      expect(desktopHomeFor(role)).toBe(home);
      expect(phoneHomeFor(role)).toBe(home);
      expect(defaultGridPageFor(role, true)).toBe(home);
      expect(isPhonePage(home)).toBe(true);
    });
  }

  it("keeps these pages out of the encoder's and admin's menus", () => {
    for (const role of ["ENCODER", "SUPERVISOR_ADMIN"] as const) {
      const pages = pagesForRole(role).map((p) => p.to);
      for (const [, home] of CASES) expect(pages).not.toContain(home);
    }
  });
});
