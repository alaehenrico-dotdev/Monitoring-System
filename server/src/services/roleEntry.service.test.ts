import { describe, expect, it, vi } from "vitest";
import { Shift } from "@prisma/client";

const dayLock = vi.hoisted(() => ({ getClosureStatus: vi.fn(), periodClosedReason: vi.fn() }));
vi.mock("./dayLock.service", () => dayLock);

import { addRoleEntry, getRoleEntryStatus } from "./roleEntry.service";

const base = { location: "ONLINE" as const, productId: 1, quantity: 5, entryDate: new Date("2026-11-28"), shift: "NIGHT" as Shift };
// 20:00 UTC is 04:00 the next morning in the shop (UTC+8): the night shift dated 2026-11-28 is still on.
const now = new Date("2026-11-28T20:00:00Z");

describe("addRoleEntry refuses before touching any stock", () => {
  it("turns away a role that has no entry page yet", async () => {
    for (const role of ["RECEIVING", "DELIVERY_OUT", "AUDITOR", "ENCODER"] as const) {
      await expect(addRoleEntry(role, base, 1, now)).rejects.toMatchObject({ status: 403 });
    }
  });

  it("rejects a zero, negative or over-precise quantity", async () => {
    for (const quantity of [0, -3, 1.234, Number.NaN]) {
      await expect(addRoleEntry("PRODUCTION", { ...base, quantity }, 1, now)).rejects.toMatchObject({ status: 400 });
    }
  });

  it("rejects a date more than a day from today (no back-dating)", async () => {
    await expect(addRoleEntry("PRODUCTION", { ...base, entryDate: new Date("2026-11-20") }, 1, now)).rejects.toMatchObject({ status: 400 });
    // Shop today is 2026-11-29, so last night (11-28) is the oldest allowed; 11-27 is not.
    await expect(addRoleEntry("PRODUCTION", { ...base, entryDate: new Date("2026-11-27") }, 1, now)).rejects.toMatchObject({ status: 400 });
  });

  it("rejects a day after the shop's today (no entering stock early)", async () => {
    await expect(addRoleEntry("PRODUCTION", { ...base, entryDate: new Date("2026-11-30") }, 1, now)).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("after today"),
    });
    // Mid-morning in the shop (02:00 UTC = 10:00 local): tomorrow is refused there too.
    const morning = new Date("2026-11-29T02:00:00Z");
    await expect(addRoleEntry("PRODUCTION", { ...base, entryDate: new Date("2026-11-30"), shift: "MORNING" }, 1, morning)).rejects.toMatchObject({ status: 400 });
  });
});

describe("getRoleEntryStatus", () => {
  const open = { locked: false, entryBlockedBy: null };

  it("reports a closed month (or the shift rules) so the page can say so before anyone types", async () => {
    dayLock.getClosureStatus.mockResolvedValue(open);
    dayLock.periodClosedReason.mockResolvedValue("2026-11 is a closed month. Ask an admin to reopen it, or request a correction instead.");
    const s = await getRoleEntryStatus("PRODUCTION", base.entryDate, base.shift);
    expect(s.closedReason).toMatch(/closed month/);
    expect(dayLock.periodClosedReason).toHaveBeenCalledWith(base.entryDate, base.shift);
  });

  it("has no closed reason when the period is open", async () => {
    dayLock.getClosureStatus.mockResolvedValue(open);
    dayLock.periodClosedReason.mockResolvedValue(null);
    const s = await getRoleEntryStatus("PRODUCTION", base.entryDate, base.shift);
    expect(s).toMatchObject({ column: "Production (In)", closedReason: null, ONLINE: { locked: false, blockedBy: null } });
  });
});
