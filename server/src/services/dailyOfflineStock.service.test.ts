import { beforeEach, describe, expect, it, vi } from "vitest";

// saveOfflineEntry now wraps itself in prisma.$transaction (see its own doc
// comment) - every repository call below is already mocked out regardless of
// which `db`/`tx` it's given, so the fake transaction client just needs to
// run the callback and doesn't need to do anything with it.
vi.mock("../lib/prisma", () => ({
  prisma: { $transaction: (cb: (tx: unknown) => unknown) => cb({}) },
  serializableTransaction: (cb: (tx: unknown) => unknown) => cb({}),
}));

vi.mock("../repositories/dailyOfflineStockRepository", () => ({
  dailyOfflineStockRepository: {
    findByProductAndDate: vi.fn(),
    findNext: vi.fn(),
    getOpeningStock: vi.fn(),
    upsert: vi.fn(),
  },
}));
vi.mock("../repositories/dailyOnlineStockRepository", () => ({
  dailyOnlineStockRepository: {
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

import { dailyOfflineStockRepository } from "../repositories/dailyOfflineStockRepository";
import { dailyOnlineStockRepository } from "../repositories/dailyOnlineStockRepository";
import { productRepository } from "../repositories/productRepository";
import { saveOfflineEntry } from "./dailyOfflineStock.service";

const PRODUCT_ID = 1;
const DATE = new Date("2026-06-15T00:00:00.000Z");
const SHIFT = "NIGHT" as const;

beforeEach(() => {
  vi.clearAllMocks();
  findForProduct.mockResolvedValue([]);
  vi.mocked(productRepository.findActiveById).mockResolvedValue({ id: PRODUCT_ID, name: "Sweet A" } as never);
  vi.mocked(dailyOfflineStockRepository.findByProductAndDate).mockResolvedValue(null);
  vi.mocked(dailyOnlineStockRepository.findByProductAndDate).mockResolvedValue(null);
  // No later saved period in these single-period fixtures, so propagateOpeningStock
  // stops immediately instead of walking forward.
  vi.mocked(dailyOfflineStockRepository.findNext).mockResolvedValue(null);
  vi.mocked(dailyOnlineStockRepository.findNext).mockResolvedValue(null);
  // `as never` on the whole mock fn, not just its return value - Prisma's
  // real .upsert() returns its own chainable `Prisma__...Client` type
  // (extra methods like `.product()`/`.encodedBy()` for `include`), which a
  // test double has no reason to actually implement.
  vi.mocked(dailyOfflineStockRepository.upsert).mockImplementation(((id: number | undefined, data: object) =>
    Promise.resolve({ id: id ?? 99, ...data })) as never);
  vi.mocked(dailyOnlineStockRepository.upsert).mockImplementation(((_id: number | undefined, data: object) =>
    Promise.resolve({ id: 98, ...data })) as never);
});

describe("saveOfflineEntry - Stock In/Out per channel", () => {
  it("persists Offline's own Remaining Stock when there's enough on hand (Stock In)", async () => {
    vi.mocked(dailyOfflineStockRepository.getOpeningStock).mockResolvedValue(10);

    await saveOfflineEntry(PRODUCT_ID, DATE, SHIFT, { deliveryOut: 4 });

    expect(dailyOfflineStockRepository.upsert).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({ remainingStock: 6 }),
      expect.anything(),
    );
  });

  it("saves a Delivery Out that takes Offline below zero (the Production In may be entered later), storing the negative balance", async () => {
    vi.mocked(dailyOfflineStockRepository.getOpeningStock).mockResolvedValue(10);

    await saveOfflineEntry(PRODUCT_ID, DATE, SHIFT, { deliveryOut: 20 });
    expect(dailyOfflineStockRepository.upsert).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({ remainingStock: -10 }),
      expect.anything(),
    );
  });

  it("keeps the two channels independent - a Delivery-only save never touches Online's table", async () => {
    vi.mocked(dailyOfflineStockRepository.getOpeningStock).mockResolvedValue(10);

    await saveOfflineEntry(PRODUCT_ID, DATE, SHIFT, { deliveryOut: 2 });

    expect(dailyOnlineStockRepository.upsert).not.toHaveBeenCalled();
  });

  it("saves a transfer that leaves Online below zero, writing the negative balance to its mirror", async () => {
    vi.mocked(dailyOfflineStockRepository.getOpeningStock).mockResolvedValue(0);
    vi.mocked(dailyOnlineStockRepository.findByProductAndDate).mockResolvedValue({
      id: 50,
      openingStock: 20,
      stockInOffToOl: 0,
      stockOutOlToOff: 0,
      productionIn: 0,
      fulfillmentOut: 0,
      rts: 0,
      encodedById: null,
    } as never);

    await saveOfflineEntry(PRODUCT_ID, DATE, SHIFT, { stockInOlToOff: 50 });
    expect(dailyOnlineStockRepository.upsert).toHaveBeenCalledWith(50, expect.objectContaining({ remainingStock: -30 }), expect.anything());
  });
});

describe("saveOfflineEntry - Delivery (Out) is the sum of the five delivery slots", () => {
  it("sums ALL slots (not just the ones in this request) into deliveryOut and remainingStock", async () => {
    vi.mocked(dailyOfflineStockRepository.getOpeningStock).mockResolvedValue(100);
    vi.mocked(dailyOfflineStockRepository.findByProductAndDate).mockResolvedValue({
      id: 7,
      openingStock: 100,
      delivery1: 20,
      delivery2: 5,
      deliveryOut: 25,
    } as never);

    await saveOfflineEntry(PRODUCT_ID, DATE, SHIFT, { delivery2: 8 });

    expect(dailyOfflineStockRepository.upsert).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ delivery1: 20, delivery2: 8, deliveryOut: 28, remainingStock: 72 }),
      expect.anything(),
    );
  });

  it("puts a flat deliveryOut (CSV import) into slot 1 and zeroes the rest", async () => {
    vi.mocked(dailyOfflineStockRepository.getOpeningStock).mockResolvedValue(100);
    vi.mocked(dailyOfflineStockRepository.findByProductAndDate).mockResolvedValue({ id: 7, openingStock: 100, delivery3: 9, deliveryOut: 9 } as never);

    await saveOfflineEntry(PRODUCT_ID, DATE, SHIFT, { deliveryOut: 15 });

    expect(dailyOfflineStockRepository.upsert).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ delivery1: 15, delivery2: 0, delivery3: 0, deliveryOut: 15 }),
      expect.anything(),
    );
  });

  it("keeps a legacy row's flat total (no slots yet) when another field is saved", async () => {
    vi.mocked(dailyOfflineStockRepository.getOpeningStock).mockResolvedValue(100);
    vi.mocked(dailyOfflineStockRepository.findByProductAndDate).mockResolvedValue({ id: 7, openingStock: 100, deliveryOut: 12 } as never);

    await saveOfflineEntry(PRODUCT_ID, DATE, SHIFT, { productionIn: 5 });

    expect(dailyOfflineStockRepository.upsert).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ delivery1: 12, deliveryOut: 12 }),
      expect.anything(),
    );
  });
});

describe("saveOfflineEntry - Delivery amounts past the fifth", () => {
  const row = { id: 7, openingStock: 100, delivery1: 1, delivery2: 2, delivery3: 3, delivery4: 4, delivery5: 5, deliveryOut: 25 };
  const sixth = { productId: PRODUCT_ID, columnKey: "deliveryOut", slotIndex: 6, amount: "10" };
  beforeEach(() => {
    vi.mocked(dailyOfflineStockRepository.getOpeningStock).mockResolvedValue(100);
    vi.mocked(dailyOfflineStockRepository.findByProductAndDate).mockResolvedValue(row as never);
    findForProduct.mockResolvedValue([sixth]);
  });

  it("stay in the total when another field, or one of the five, is saved", async () => {
    await saveOfflineEntry(PRODUCT_ID, DATE, SHIFT, { productionIn: 5 });
    expect(dailyOfflineStockRepository.upsert).toHaveBeenLastCalledWith(7, expect.objectContaining({ deliveryOut: 25, remainingStock: 80 }), expect.anything());
    await saveOfflineEntry(PRODUCT_ID, DATE, SHIFT, { delivery1: 2 });
    expect(dailyOfflineStockRepository.upsert).toHaveBeenLastCalledWith(7, expect.objectContaining({ deliveryOut: 26 }), expect.anything());
    // None of them asked for the stored amount to go.
    for (const call of replaceColumns.mock.calls) expect(call[4]).toEqual([]);
  });

  it("are replaced by a flat Delivery (Out), which is the whole figure", async () => {
    await saveOfflineEntry(PRODUCT_ID, DATE, SHIFT, { deliveryOut: 15 });
    expect(dailyOfflineStockRepository.upsert).toHaveBeenCalledWith(7, expect.objectContaining({ delivery1: 15, delivery2: 0, deliveryOut: 15 }), expect.anything());
    expect(replaceColumns).toHaveBeenCalledWith("OFFLINE", PRODUCT_ID, DATE, SHIFT, ["deliveryOut"], [], undefined, expect.anything());
  });
});

describe("saveOfflineEntry - added-column amounts that no longer add up to their total", () => {
  const amount = (columnKey: string, slotIndex: number, value: number) => ({ productId: PRODUCT_ID, columnKey, slotIndex, amount: String(value) });
  const dropped = () => replaceColumns.mock.calls.filter((c) => c[5].length === 0 && c[4].length > 0).map((c) => [c[0], c[4]]);
  beforeEach(() => vi.mocked(dailyOfflineStockRepository.getOpeningStock).mockResolvedValue(100));

  it("drops the ones behind a total changed on its own, and keeps the ones that still match", async () => {
    vi.mocked(dailyOfflineStockRepository.findByProductAndDate).mockResolvedValue({ id: 7, openingStock: 100, productionIn: 10, backloads: 0.3 } as never);
    findForProduct.mockResolvedValue([amount("productionIn", 1, 4), amount("productionIn", 2, 6), amount("backloads", 1, 0.1), amount("backloads", 2, 0.2)]);
    await saveOfflineEntry(PRODUCT_ID, DATE, SHIFT, { productionIn: 12 });
    expect(dropped()).toEqual([["OFFLINE", ["productionIn"]]]);
  });

  it("drops the other page's ones when a transfer mirrored to it changes its total", async () => {
    vi.mocked(dailyOnlineStockRepository.findByProductAndDate).mockResolvedValue({ id: 50, openingStock: 20, stockOutOlToOff: 5 } as never);
    findForProduct.mockImplementation(async (location: string) => (location === "ONLINE" ? [amount("stockOutOlToOff", 1, 2), amount("stockOutOlToOff", 2, 3)] : []));
    await saveOfflineEntry(PRODUCT_ID, DATE, SHIFT, { stockInOlToOff: 8 });
    expect(dailyOnlineStockRepository.upsert).toHaveBeenCalledWith(50, expect.objectContaining({ stockOutOlToOff: 8 }), expect.anything());
    expect(dropped()).toEqual([["ONLINE", ["stockOutOlToOff"]]]);
  });
});

describe("saveOfflineEntry - Upsell (Out)", () => {
  it("refuses a fraction with a clear message instead of leaving it to the database", async () => {
    vi.mocked(dailyOfflineStockRepository.getOpeningStock).mockResolvedValue(10);
    await expect(saveOfflineEntry(PRODUCT_ID, DATE, SHIFT, { upsellOut: 1.5 })).rejects.toMatchObject({ status: 400, message: "Upsell (Out) must be a whole number." });
    expect(dailyOfflineStockRepository.upsert).not.toHaveBeenCalled();
  });
});
