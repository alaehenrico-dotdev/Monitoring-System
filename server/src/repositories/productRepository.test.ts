import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => {
  const table = () => ({ count: vi.fn(async () => 0) });
  return {
    product: { findMany: vi.fn(), update: vi.fn(), create: vi.fn(), delete: vi.fn() },
    dailyOnlineStock: table(),
    dailyOfflineStock: table(),
    dailyStockExtra: table(),
    manualCount: table(),
    pendingRelease: table(),
    roleEntry: table(),
    manualCountSubmissionLine: table(),
  };
});
vi.mock("../lib/prisma", () => ({ prisma: prismaMock }));

import { productRepository } from "./productRepository";

beforeEach(() => {
  vi.clearAllMocks();
  productRepository.invalidateCache();
});

describe("the cached product list", () => {
  it("is not left holding the old list by a grid that loads while a product is being saved", async () => {
    prismaMock.product.findMany.mockResolvedValue([{ id: 1, name: "Old name" }]);
    prismaMock.product.update.mockImplementation(async () => {
      await productRepository.findActive(); // another request, mid-save
      prismaMock.product.findMany.mockResolvedValue([{ id: 1, name: "New name" }]);
      return { id: 1, name: "New name" };
    });
    await productRepository.update(1, { name: "New name" } as never);
    expect(await productRepository.findActive()).toEqual([{ id: 1, name: "New name" }]);
  });
});

describe("countReferences", () => {
  it.each(["dailyOnlineStock", "dailyOfflineStock", "dailyStockExtra", "manualCount", "pendingRelease", "roleEntry", "manualCountSubmissionLine"] as const)(
    "counts a product used only in %s as having history",
    async (table) => {
      prismaMock[table].count.mockResolvedValueOnce(2);
      expect(await productRepository.countReferences(7)).toBe(2);
    },
  );
});
