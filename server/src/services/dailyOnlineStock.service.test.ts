import { beforeEach, describe, expect, it, vi } from "vitest";

// saveOnlineEntry now wraps itself in prisma.$transaction (see its own doc
// comment) - every repository call below is already mocked out regardless of
// which `db`/`tx` it's given, so the fake transaction client just needs to
// run the callback and doesn't need to do anything with it.
vi.mock("../lib/prisma", () => ({
  prisma: { $transaction: (cb: (tx: unknown) => unknown) => cb({}) },
  serializableTransaction: (cb: (tx: unknown) => unknown) => cb({}),
}));

vi.mock("../repositories/dailyOnlineStockRepository", () => ({
  dailyOnlineStockRepository: {
    findByProductAndDate: vi.fn(),
    findNext: vi.fn(),
    getOpeningStock: vi.fn(),
    upsert: vi.fn(),
  },
}));
vi.mock("../repositories/dailyOfflineStockRepository", () => ({
  dailyOfflineStockRepository: {
    findByProductAndDate: vi.fn(),
    findNext: vi.fn(),
    getOpeningStock: vi.fn(),
    upsert: vi.fn(),
  },
}));
const { findForProduct, replaceColumns } = vi.hoisted(() => ({ findForProduct: vi.fn(), replaceColumns: vi.fn() }));
vi.mock("../repositories/dailyStockExtraRepository", () => ({ dailyStockExtraRepository: { findForProduct, replaceColumns } }));
vi.mock("../repositories/sheetExtraColumnRepository", () => ({ sheetExtraColumnRepository: { sync: vi.fn() } }));
vi.mock("../repositories/productRepository", () => ({
  productRepository: {
    findActiveById: vi.fn(),
  },
}));
vi.mock("./dayLock.service", () => ({ assertPeriodOpen: vi.fn(), assertEarlierDaysFinished: vi.fn(), isCounterpartLocked: vi.fn().mockResolvedValue(false) }));
vi.mock("./changeLog.service", () => ({
  recordChange: vi.fn(),
}));

import { dailyOnlineStockRepository } from "../repositories/dailyOnlineStockRepository";
import { dailyOfflineStockRepository } from "../repositories/dailyOfflineStockRepository";
import { productRepository } from "../repositories/productRepository";
import { saveOnlineEntry } from "./dailyOnlineStock.service";

const PRODUCT_ID = 1;
const DATE = new Date("2026-06-15T00:00:00.000Z");
const SHIFT = "NIGHT" as const;

// Every scenario below saves a product with no existing Online row and no
// existing Offline row unless a test overrides it - keeps each test's own
// setup limited to just what it's actually exercising.
beforeEach(() => {
  vi.clearAllMocks();
  findForProduct.mockResolvedValue([]);
  vi.mocked(productRepository.findActiveById).mockResolvedValue({ id: PRODUCT_ID, name: "Sweet A" } as never);
  vi.mocked(dailyOnlineStockRepository.findByProductAndDate).mockResolvedValue(null);
  vi.mocked(dailyOfflineStockRepository.findByProductAndDate).mockResolvedValue(null);
  // No later saved period in these single-period fixtures, so propagateOpeningStock
  // stops immediately instead of walking forward.
  vi.mocked(dailyOnlineStockRepository.findNext).mockResolvedValue(null);
  vi.mocked(dailyOfflineStockRepository.findNext).mockResolvedValue(null);
  // `as never` on the whole mock fn, not just its return value - Prisma's
  // real .upsert() returns its own chainable `Prisma__...Client` type
  // (extra methods like `.product()`/`.encodedBy()` for `include`), which a
  // test double has no reason to actually implement.
  vi.mocked(dailyOnlineStockRepository.upsert).mockImplementation(((_id: number | undefined, data: object) =>
    Promise.resolve({ id: 99, ...data })) as never);
  vi.mocked(dailyOfflineStockRepository.upsert).mockImplementation(((_id: number | undefined, data: object) =>
    Promise.resolve({ id: 98, ...data })) as never);
});

describe("saveOnlineEntry - Stock In/Out per channel", () => {
  it("persists Online's own Remaining Stock when there's enough on hand (Stock In)", async () => {
    vi.mocked(dailyOnlineStockRepository.getOpeningStock).mockResolvedValue(10);

    await saveOnlineEntry(PRODUCT_ID, DATE, SHIFT, { fulfillmentOut: 5 });

    expect(dailyOnlineStockRepository.upsert).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({ remainingStock: 5 }),
      expect.anything(),
    );
  });

  it("saves a Stock Out that takes Online below zero (the In may be entered later), storing the negative balance", async () => {
    vi.mocked(dailyOnlineStockRepository.getOpeningStock).mockResolvedValue(10);

    await saveOnlineEntry(PRODUCT_ID, DATE, SHIFT, { fulfillmentOut: 15 });
    expect(dailyOnlineStockRepository.upsert).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({ remainingStock: -5 }),
      expect.anything(),
    );
  });

  it("keeps the two channels independent - a Fulfillment-only save never touches Offline's table", async () => {
    vi.mocked(dailyOnlineStockRepository.getOpeningStock).mockResolvedValue(10);

    await saveOnlineEntry(PRODUCT_ID, DATE, SHIFT, { fulfillmentOut: 3 });

    // No transfer fields changed (both default to 0, matching what a
    // nonexistent Offline row would also mirror as) - the mirror's own
    // no-op guard means Offline is never written to.
    expect(dailyOfflineStockRepository.upsert).not.toHaveBeenCalled();
  });

  it("saves a transfer that leaves the OTHER channel below zero, writing the negative balance to its mirror", async () => {
    // Online is only receiving stock here, so its own Remaining Stock is
    // trivially non-negative - the real constraint is on Offline, which is
    // what's actually giving up the 50 units being pulled in.
    vi.mocked(dailyOnlineStockRepository.getOpeningStock).mockResolvedValue(0);
    vi.mocked(dailyOfflineStockRepository.findByProductAndDate).mockResolvedValue({
      id: 50,
      openingStock: 20,
      stockInOlToOff: 0,
      stockOutOffToOl: 0,
      productionIn: 0,
      deliveryOut: 0,
      backloads: 0,
      encodedById: null,
    } as never);

    await saveOnlineEntry(PRODUCT_ID, DATE, SHIFT, { stockInOffToOl: 50 });
    expect(dailyOfflineStockRepository.upsert).toHaveBeenCalledWith(50, expect.objectContaining({ remainingStock: -30 }), expect.anything());
  });
});

describe("saveOnlineEntry - added-column amounts that no longer add up to their total", () => {
  const amount = (columnKey: string, slotIndex: number, value: number) => ({ productId: PRODUCT_ID, columnKey, slotIndex, amount: String(value) });
  const dropped = () => replaceColumns.mock.calls.filter((c) => c[5].length === 0 && c[4].length > 0).map((c) => [c[0], c[4]]);
  beforeEach(() => vi.mocked(dailyOnlineStockRepository.getOpeningStock).mockResolvedValue(100));

  it("drops the ones behind a total changed on its own, and keeps the ones that still match", async () => {
    vi.mocked(dailyOnlineStockRepository.findByProductAndDate).mockResolvedValue({ id: 7, openingStock: 100, productionIn: 10, rts: 0.3 } as never);
    findForProduct.mockResolvedValue([amount("productionIn", 1, 4), amount("productionIn", 2, 6), amount("rts", 1, 0.1), amount("rts", 2, 0.2)]);
    await saveOnlineEntry(PRODUCT_ID, DATE, SHIFT, { productionIn: 12 });
    expect(dropped()).toEqual([["ONLINE", ["productionIn"]]]);
  });

  it("drops Offline's ones when a transfer mirrored to it changes its total", async () => {
    vi.mocked(dailyOfflineStockRepository.findByProductAndDate).mockResolvedValue({ id: 60, openingStock: 20, stockInOlToOff: 5 } as never);
    findForProduct.mockImplementation(async (location: string) => (location === "OFFLINE" ? [amount("stockInOlToOff", 1, 2), amount("stockInOlToOff", 2, 3)] : []));
    await saveOnlineEntry(PRODUCT_ID, DATE, SHIFT, { stockOutOlToOff: 8 });
    expect(dailyOfflineStockRepository.upsert).toHaveBeenCalledWith(60, expect.objectContaining({ stockInOlToOff: 8 }), expect.anything());
    expect(dropped()).toEqual([["OFFLINE", ["stockInOlToOff"]]]);
  });
});
