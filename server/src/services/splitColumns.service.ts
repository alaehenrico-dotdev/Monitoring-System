import { Shift, StockLocation } from "@prisma/client";
import type { Db } from "../lib/prisma";
import { dailyStockExtraRepository, type StockExtraRow } from "../repositories/dailyStockExtraRepository";
import { totalsFromExtras } from "../utils/stockExtras";
import { toNum } from "../utils/stockMath";

/**
 * Drops the added-column amounts ("+1", "+2"...) behind each column in `totals` whose sum is no
 * longer the column's total.
 *
 * A total can change without its amounts: a transfer mirrored from the other page, an approved
 * correction, an import. The amounts then describe the old figure, and because the entry page
 * sends every added column with each save, the next save of ANY cell on that row would add them
 * up again and quietly put the old total back (on both pages, for a transfer). The new total
 * wins; the sheet keeps its columns and shows it in the first one (layoutCellsFor).
 *
 * Returns the rows it removed, so the caller can keep them in the change log.
 */
export async function dropOutdatedSplits(
  location: StockLocation,
  row: { productId: number; entryDate: Date; shift: Shift },
  totals: Record<string, number>,
  stored: StockExtraRow[],
  db: Db,
): Promise<StockExtraRow[]> {
  const sums = totalsFromExtras(stored.map((e) => ({ columnKey: e.columnKey, slotIndex: e.slotIndex, amount: toNum(e.amount as never) })));
  const outdated = Object.keys(totals).filter((column) => sums[column] !== undefined && sums[column] !== totals[column]);
  if (outdated.length === 0) return [];
  await dailyStockExtraRepository.replaceColumns(location, row.productId, row.entryDate, row.shift, outdated, [], undefined, db);
  return stored.filter((e) => outdated.includes(e.columnKey));
}
