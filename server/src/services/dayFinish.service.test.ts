import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => {
  const m = {
    dailyOnlineStock: { count: vi.fn(), findMany: vi.fn(), aggregate: vi.fn() },
    dailyOfflineStock: { count: vi.fn(), findMany: vi.fn(), aggregate: vi.fn() },
    product: { count: vi.fn(), findMany: vi.fn() },
    manualCount: { findMany: vi.fn() },
    dayClosure: { findUnique: vi.fn(), findMany: vi.fn() },
    $transaction: vi.fn(),
  };
  m.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(m));
  return m;
});
vi.mock("../lib/prisma", () => ({
  prisma: prismaMock,
  serializableTransaction: (fn: (tx: unknown) => unknown) => prismaMock.$transaction(fn),
}));
vi.mock("../lib/realtime", () => ({ broadcastRealtimeEvent: vi.fn(), SCOPES: new Proxy({}, { get: () => [] }) }));

const closePeriod = vi.hoisted(() => vi.fn());
const assertEarlierDaysFinished = vi.hoisted(() => vi.fn());
vi.mock("./dayLock.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./dayLock.service")>()),
  closePeriod,
  assertEarlierDaysFinished,
}));
const buildDailyReport = vi.hoisted(() => vi.fn());
vi.mock("./reports.service", () => ({ buildDailyReport }));
const saveSnapshot = vi.hoisted(() => vi.fn());
vi.mock("./dailyReportSnapshot.service", () => ({ saveSnapshot }));
const recordReportHistoryIn = vi.hoisted(() => vi.fn());
vi.mock("./reportHistory.service", () => ({ recordReportHistoryIn }));
const notifyDailyReportSaved = vi.hoisted(() => vi.fn());
vi.mock("../lib/reportSaved", () => ({ notifyDailyReportSaved }));
const logSystemEvent = vi.hoisted(() => vi.fn());
vi.mock("./changeLog.service", () => ({ logSystemEvent }));

import { finishDay, getFinishChecklist, getFinishSummary } from "./dayFinish.service";

const DATE = new Date("2026-10-14T00:00:00.000Z");

function summary(online: number, offline: number, locked: { online?: boolean; offline?: boolean } = {}) {
  prismaMock.dailyOnlineStock.count.mockResolvedValue(online);
  prismaMock.dailyOfflineStock.count.mockResolvedValue(offline);
  prismaMock.product.count.mockResolvedValue(60);
  const onlineLocked = locked.online ?? false;
  const offlineLocked = locked.offline ?? false;
  prismaMock.dayClosure.findUnique.mockResolvedValue(
    onlineLocked || offlineLocked ? { isClosed: onlineLocked && offlineLocked, onlineLocked, offlineLocked } : null,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.dailyOnlineStock.findMany.mockResolvedValue([]);
  prismaMock.dailyOfflineStock.findMany.mockResolvedValue([]);
  // Nothing changes between the checks and the lock, unless a test says otherwise.
  prismaMock.dailyOnlineStock.aggregate.mockResolvedValue({ _count: { _all: 58 } });
  prismaMock.dailyOfflineStock.aggregate.mockResolvedValue({ _count: { _all: 60 } });
  prismaMock.dayClosure.findMany.mockResolvedValue([]);
});

const negativeRow = { productId: 3, remainingStock: "-5.00", product: { name: "APPLE" } };

describe("finishDay", () => {
  it("refuses a shift with nothing saved", async () => {
    summary(0, 0);
    await expect(finishDay(DATE, "NIGHT", "ONLINE", 1)).rejects.toMatchObject({ status: 400 });
    expect(closePeriod).not.toHaveBeenCalled();
  });

  it("locks entries only and saves the snapshot in one transaction when the other page is already finished", async () => {
    summary(58, 60, { offline: true });
    buildDailyReport.mockResolvedValue({ date: "2026-10-14" });
    const result = await finishDay(DATE, "NIGHT", "ONLINE", 7);
    expect(closePeriod).toHaveBeenCalledWith(DATE, "NIGHT", { entriesOnly: true, userId: 7, location: "ONLINE" }, prismaMock);
    expect(saveSnapshot).toHaveBeenCalledWith(DATE, { date: "2026-10-14" }, 7, prismaMock);
    expect(result.finished).toBe(true);
  });

  it("starts over when the other page is finished meanwhile, so the day still gets its saved report", async () => {
    summary(58, 60);
    buildDailyReport.mockResolvedValue({ date: "2026-10-14" });
    // The other encoder's lock lands after the checks and before this lock.
    prismaMock.dayClosure.findMany.mockResolvedValueOnce([]).mockImplementation(async () => {
      summary(58, 60, { offline: true });
      return [{ id: 1, onlineLocked: false, offlineLocked: true }];
    });
    const result = await finishDay(DATE, "NIGHT", "ONLINE", 7);
    expect(closePeriod).toHaveBeenCalledTimes(1);
    expect(saveSnapshot).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ finished: true, reportSaved: true });
  });

  it("gives up with nothing locked when entries keep changing while it is finishing", async () => {
    summary(58, 0);
    buildDailyReport.mockResolvedValue({ date: "2026-10-14" });
    let saves = 0;
    prismaMock.dailyOnlineStock.aggregate.mockImplementation(async () => ({ _count: { _all: ++saves } }));
    await expect(finishDay(DATE, "NIGHT", "ONLINE", 7)).rejects.toMatchObject({ status: 409 });
    expect(closePeriod).not.toHaveBeenCalled();
    expect(saveSnapshot).not.toHaveBeenCalled();
  });

  it("lists the saved report in Daily Report History, in the same transaction", async () => {
    summary(58, 60, { offline: true });
    buildDailyReport.mockResolvedValue({ date: "2026-10-14" });
    await finishDay(DATE, "NIGHT", "ONLINE", 7);
    expect(recordReportHistoryIn).toHaveBeenCalledWith(
      prismaMock,
      { type: "Daily Report", scope: "2026-10-14", route: "/daily-report?history=1&date=2026-10-14", section: "all" },
      7,
    );
  });

  it("tells Drive about the saved report only once the report is saved", async () => {
    summary(58, 60, { offline: true });
    buildDailyReport.mockResolvedValue({ date: "2026-10-14" });
    await finishDay(DATE, "NIGHT", "ONLINE", 7);
    expect(notifyDailyReportSaved).toHaveBeenCalledWith(DATE);
    // It runs after the transaction, not inside it.
    expect(notifyDailyReportSaved.mock.invocationCallOrder[0]).toBeGreaterThan(prismaMock.$transaction.mock.invocationCallOrder[0]);
  });

  it("does not tell Drive anything while the report is still live", async () => {
    summary(58, 60);
    await finishDay(DATE, "NIGHT", "ONLINE", 7);
    expect(notifyDailyReportSaved).not.toHaveBeenCalled();
  });

  it("locks only its own page and leaves the report live while the other page is still being entered", async () => {
    summary(58, 60);
    const result = await finishDay(DATE, "NIGHT", "ONLINE", 7);
    expect(closePeriod).toHaveBeenCalledWith(DATE, "NIGHT", { entriesOnly: true, userId: 7, location: "ONLINE" }, prismaMock);
    expect(assertEarlierDaysFinished).toHaveBeenCalledWith(DATE, expect.anything(), "ONLINE", "finish");
    expect(saveSnapshot).not.toHaveBeenCalled();
    expect(result).toMatchObject({ finished: true, reportSaved: false });
  });

  it("saves the snapshot when the other page has nothing saved at all", async () => {
    summary(58, 0);
    await finishDay(DATE, "NIGHT", "ONLINE", 7);
    expect(saveSnapshot).toHaveBeenCalled();
  });

  it("refuses to finish a page that has nothing saved, even if the other has", async () => {
    summary(0, 60);
    await expect(finishDay(DATE, "NIGHT", "ONLINE", 7)).rejects.toMatchObject({ status: 400 });
  });

  it("treats a page finished by someone else as already done, without touching the other", async () => {
    summary(58, 60, { online: true });
    expect((await finishDay(DATE, "NIGHT", "ONLINE", 7)).finished).toBe(false);
    expect((await finishDay(DATE, "NIGHT", "OFFLINE", 7)).finished).toBe(true);
  });

  it("refuses to finish a day while an earlier day is unfinished", async () => {
    summary(58, 60);
    assertEarlierDaysFinished.mockRejectedValueOnce(Object.assign(new Error("Finish 2026-10-13 first"), { status: 409 }));
    await expect(finishDay(DATE, "NIGHT", "ONLINE", 1)).rejects.toMatchObject({ status: 409 });
    expect(closePeriod).not.toHaveBeenCalled();
  });

  it("is a no-op when the shift is already finished", async () => {
    summary(58, 60, { online: true, offline: true });
    const result = await finishDay(DATE, "NIGHT", "ONLINE", 7);
    expect(result.finished).toBe(false);
    expect(closePeriod).not.toHaveBeenCalled();
    expect(saveSnapshot).not.toHaveBeenCalled();
    expect(recordReportHistoryIn).not.toHaveBeenCalled();
  });

  describe("negative stock", () => {
    beforeEach(() => {
      summary(58, 60);
      prismaMock.dailyOnlineStock.findMany.mockResolvedValue([negativeRow]);
    });

    it("lists the negative products in the finish summary", async () => {
      const s = await getFinishSummary(DATE, "NIGHT", "ONLINE");
      expect(s.negatives).toEqual([{ productId: 3, name: "APPLE", remainingStock: -5 }]);
    });

    it("stops an encoder finishing over negative stock", async () => {
      await expect(finishDay(DATE, "NIGHT", "ONLINE", 1)).rejects.toMatchObject({ status: 409 });
      expect(closePeriod).not.toHaveBeenCalled();
    });

    it("needs a reason from a supervisor", async () => {
      await expect(finishDay(DATE, "NIGHT", "ONLINE", 1, { allowed: true })).rejects.toMatchObject({ status: 400 });
      await expect(finishDay(DATE, "NIGHT", "ONLINE", 1, { allowed: true, reason: " x " })).rejects.toMatchObject({ status: 400 });
      expect(closePeriod).not.toHaveBeenCalled();
    });

    it("lets a supervisor finish with a reason, and records the sign-off", async () => {
      const result = await finishDay(DATE, "NIGHT", "ONLINE", 9, { allowed: true, reason: "Production In arrives tomorrow" });
      expect(result.finished).toBe(true);
      expect(closePeriod).toHaveBeenCalled();
      expect(logSystemEvent).toHaveBeenCalledWith(
        "negative_stock_signoff",
        expect.objectContaining({ shift: "NIGHT", location: "ONLINE", reason: "Production In arrives tomorrow" }),
        9,
      );
    });
  });
});

describe("getFinishChecklist", () => {
  it("names products with no saved entry and counts saved ones with no manual count", async () => {
    prismaMock.dailyOfflineStock.findMany.mockResolvedValue([{ productId: 1 }, { productId: 2 }]);
    prismaMock.product.findMany.mockResolvedValue([
      { id: 1, name: "APPLE" },
      { id: 2, name: "BANANA" },
      { id: 3, name: "CHERRY" },
    ]);
    prismaMock.manualCount.findMany.mockResolvedValue([{ productId: 1 }]);
    expect(await getFinishChecklist(DATE, "NIGHT", "OFFLINE")).toEqual({
      missing: [{ productId: 3, name: "CHERRY" }],
      missingCount: 1,
      uncounted: 1,
    });
  });

  it("caps the named products but still reports how many are missing", async () => {
    prismaMock.dailyOnlineStock.findMany.mockResolvedValue([]);
    prismaMock.product.findMany.mockResolvedValue(Array.from({ length: 14 }, (_, i) => ({ id: i + 1, name: `P${i + 1}` })));
    prismaMock.manualCount.findMany.mockResolvedValue([]);
    const r = await getFinishChecklist(DATE, "NIGHT", "ONLINE");
    expect(r.missing).toHaveLength(10);
    expect(r.missingCount).toBe(14);
    expect(r.uncounted).toBe(0);
  });
});
