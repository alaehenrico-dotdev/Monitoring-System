import { prisma, type Db } from "../lib/prisma";
import { getOrSet, invalidatePrefix } from "../lib/cache";

export interface ProductCreateData {
  sku?: string;
  name: string;
  category: string;
  unit: string;
  sortOrder: number;
  lowStockThreshold?: number | null;
}

export interface ProductUpdateData {
  sku?: string | null;
  name?: string;
  category?: string;
  unit?: string;
  sortOrder?: number;
  isActive?: boolean;
  lowStockThreshold?: number | null;
}

const CACHE_PREFIX = "products:";
const CACHE_KEY_ACTIVE = `${CACHE_PREFIX}active`;
const CACHE_KEY_ALL = `${CACHE_PREFIX}all`;
// The product master list (Section 4.1) is read on nearly every grid,
// report, and the receipt item picker, but only ever changes through a
// deliberate admin action (add/rename/deactivate a SKU) - a short TTL plus
// write-time invalidation keeps it from being re-queried on every request
// without any risk of an admin's edit going unnoticed for long.
const TTL_MS = 60_000;

// `id` last so two products sharing a sortOrder never swap places between requests.
const ORDER_BY = [{ sortOrder: "asc" }, { name: "asc" }, { id: "asc" }] as const;

/// Section 5.1 - products: the master list every other table reads from.
export const productRepository = {
  findActive() {
    return getOrSet(CACHE_KEY_ACTIVE, TTL_MS, () =>
      prisma.product.findMany({ where: { isActive: true }, orderBy: [...ORDER_BY] })
    );
  },

  findAll(includeInactive: boolean) {
    const cacheKey = includeInactive ? CACHE_KEY_ALL : CACHE_KEY_ACTIVE;
    return getOrSet(cacheKey, TTL_MS, () =>
      prisma.product.findMany({ where: includeInactive ? undefined : { isActive: true }, orderBy: [...ORDER_BY] })
    );
  },

  findById(id: number) {
    return prisma.product.findUnique({ where: { id } });
  },

  findActiveById(id: number, db: Db = prisma) {
    return db.product.findFirst({ where: { id, isActive: true } });
  },

  /// Whoever holds this SKU code (the column is unique; matching follows the
  /// column's case-insensitive collation), for a duplicate check before an edit.
  findBySku(sku: string) {
    return prisma.product.findFirst({ where: { sku }, select: { id: true, name: true } });
  },

  /// Rows anywhere that point at this product. Any of them means it has history
  /// and must be deactivated, not deleted (the foreign keys would refuse anyway).
  async countReferences(id: number): Promise<number> {
    const [online, offline, extras, counts, pending, roleEntries, auditorLines] = await Promise.all([
      prisma.dailyOnlineStock.count({ where: { productId: id } }),
      prisma.dailyOfflineStock.count({ where: { productId: id } }),
      prisma.dailyStockExtra.count({ where: { productId: id } }),
      prisma.manualCount.count({ where: { productId: id } }),
      prisma.pendingRelease.count({ where: { productId: id } }),
      prisma.roleEntry.count({ where: { productId: id } }),
      prisma.manualCountSubmissionLine.count({ where: { productId: id } }),
    ]);
    return online + offline + extras + counts + pending + roleEntries + auditorLines;
  },

  // The writes below clear the cache AFTER they land: cleared before, a grid loading in
  // between would put the old list straight back for another minute.
  async delete(id: number) {
    const deleted = await prisma.product.delete({ where: { id } });
    invalidatePrefix(CACHE_PREFIX);
    return deleted;
  },

  findByNameAndCategory(name: string, category: string) {
    return prisma.product.findFirst({ where: { name, category } });
  },

  /// One order across the whole list (admins can arrange it freely), so a new
  /// product goes to the end rather than into the middle of its category.
  async nextSortOrder(): Promise<number> {
    const result = await prisma.product.aggregate({ _max: { sortOrder: true } });
    return (result._max.sortOrder ?? 0) + 1;
  },

  /// For writers that change products inside their own transaction.
  invalidateCache() {
    invalidatePrefix(CACHE_PREFIX);
  },

  async create(data: ProductCreateData) {
    const created = await prisma.product.create({ data });
    invalidatePrefix(CACHE_PREFIX);
    return created;
  },

  async update(id: number, data: ProductUpdateData) {
    const updated = await prisma.product.update({ where: { id }, data });
    invalidatePrefix(CACHE_PREFIX);
    return updated;
  },
};