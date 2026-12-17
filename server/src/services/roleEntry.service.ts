import { Role, Shift } from "@prisma/client";
import { prisma, serializableTransaction } from "../lib/prisma";
import { HttpError } from "../utils/HttpError";
import { toDateOnlyString } from "../utils/date";
import { toNum } from "../utils/stockMath";
import { MAX_EXTRAS_PER_COLUMN } from "../utils/stockExtras";
import { broadcastRealtimeEvent, SCOPES } from "../lib/realtime";
import { dailyOnlineStockRepository } from "../repositories/dailyOnlineStockRepository";
import { dailyOfflineStockRepository } from "../repositories/dailyOfflineStockRepository";
import { dailyStockExtraRepository } from "../repositories/dailyStockExtraRepository";
import { productRepository } from "../repositories/productRepository";
import { recordChange } from "./changeLog.service";
import { saveOnlineEntry } from "./dailyOnlineStock.service";
import { saveOfflineEntry } from "./dailyOfflineStock.service";
import { getClosureStatus, periodClosedReason } from "./dayLock.service";

/**
 * Entries from a movement role's own page. Each role owns ONE grid column; an amount entered here
 * is added to that column through the normal entry save (the same path a released pending item
 * takes), so every rule of the grid applies: a finished period refuses it, days are finished in
 * order, and the change is logged and carried forward. A RoleEntry row records where the amount
 * came from - the role is the source tag.
 *
 * Only Production is wired up. Receiving and Delivery Out stay empty pages until their column and
 * rules are decided; a role missing from ROLE_COLUMNS is refused here.
 */
export const ROLE_COLUMNS: Partial<Record<Role, { columnKey: "productionIn"; label: string }>> = {
  PRODUCTION: { columnKey: "productionIn", label: "Production (In)" },
};

export type EntryLoc = "ONLINE" | "OFFLINE";

/// Entries go into the current shift, whose date is the shop's today - or yesterday, for a night
/// shift past midnight (client utils/shift.ts getCurrentShiftAndDate). So exactly those two dates
/// are accepted: an old, merely-unfinished day cannot quietly receive back-dated stock, and no day
/// ahead can receive stock early.
const DAY_MS = 86_400_000;
/// The shop's wall clock is UTC+8 (the same offset the Admin Queue and the audit use for "today").
const LOCAL_UTC_OFFSET_HOURS = 8;
function shopToday(now: Date): string {
  return toDateOnlyString(new Date(now.getTime() + LOCAL_UTC_OFFSET_HOURS * 3_600_000));
}
const MAX_QUANTITY = 99_999_999;
const round2 = (n: number) => Math.round(n * 100) / 100;

function columnFor(role: Role) {
  const col = ROLE_COLUMNS[role];
  if (!col) throw HttpError.forbidden("This account does not have an entry page yet.");
  return col;
}

export interface RoleEntryInput {
  location: EntryLoc;
  productId: number;
  quantity: number;
  entryDate: Date;
  shift: Shift;
}

export async function addRoleEntry(role: Role, input: RoleEntryInput, userId: number, now: Date = new Date()) {
  const col = columnFor(role);
  if (!(input.quantity > 0) || input.quantity > MAX_QUANTITY) throw HttpError.badRequest("Quantity must be more than 0.");
  if (round2(input.quantity) !== input.quantity) throw HttpError.badRequest("Quantity can have at most 2 decimals.");

  const today = shopToday(now);
  const day = toDateOnlyString(input.entryDate);
  const dayDiff = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
  if (dayDiff > 0) {
    throw HttpError.badRequest(`Enter into the current shift. ${day} is after today (${today}).`);
  }
  if (dayDiff < -1) {
    throw HttpError.badRequest(`Enter into the current shift (today, ${today}, or last night's). ${day} is too far back.`);
  }

  const created = await serializableTransaction(async (tx) => {
    const product = await productRepository.findActiveById(input.productId, tx);
    if (!product) throw HttpError.notFound("Active product not found");

    const repo = input.location === "ONLINE" ? dailyOnlineStockRepository : dailyOfflineStockRepository;
    const existing = await repo.findByProductAndDate(input.productId, input.entryDate, input.shift, tx);
    const extras = (
      await dailyStockExtraRepository.findForProduct(input.location, input.productId, input.entryDate, input.shift, tx)
    ).filter((e) => e.columnKey === col.columnKey);

    // Same rule as a release: a cell that already holds individually-entered amounts gets this one
    // as one more of them, so the total and the amounts behind it still agree.
    let figures: { productionIn?: number; extras?: { columnKey: string; slotIndex: number; amount: number }[] };
    if (extras.length > 0) {
      if (extras.length >= MAX_EXTRAS_PER_COLUMN) {
        throw HttpError.badRequest(`${col.label} already has ${MAX_EXTRAS_PER_COLUMN} added columns for this product and shift; ask the encoder to combine some first.`);
      }
      const nextSlot = Math.max(...extras.map((e) => e.slotIndex)) + 1;
      figures = {
        extras: [
          ...extras.map((e) => ({ columnKey: col.columnKey, slotIndex: e.slotIndex, amount: toNum(e.amount) })),
          { columnKey: col.columnKey, slotIndex: nextSlot, amount: input.quantity },
        ],
      };
    } else {
      figures = { productionIn: round2(toNum(existing?.productionIn) + input.quantity) };
    }

    if (input.location === "ONLINE") await saveOnlineEntry(input.productId, input.entryDate, input.shift, figures, userId, tx);
    else await saveOfflineEntry(input.productId, input.entryDate, input.shift, figures, userId, tx);

    const row = await tx.roleEntry.create({
      data: {
        role,
        columnKey: col.columnKey,
        location: input.location,
        productId: input.productId,
        quantity: input.quantity,
        entryDate: input.entryDate,
        shift: input.shift,
        enteredById: userId,
      },
      include: { product: { select: { id: true, name: true, sku: true, unit: true } } },
    });
    await recordChange({ tableName: "role_entries", recordId: row.id, action: "CREATE", changedById: userId, newValue: row }, tx);
    return row;
  });
  broadcastRealtimeEvent(SCOPES.roleEntry);
  return created;
}

/// What this person entered in one shift, newest first. Their own entries only: never the grid's
/// figures, totals or anyone else's work.
export function listMyRoleEntries(userId: number, entryDate: Date, shift: Shift) {
  return prisma.roleEntry.findMany({
    where: { enteredById: userId, entryDate, shift },
    include: { product: { select: { id: true, name: true, sku: true, unit: true } } },
    orderBy: { id: "desc" },
    take: 500,
  });
}

/// Whether the shift can take entries right now, so the page can say so before anyone types:
/// each side's lock, the earlier day that must be finished first, and anything that closes both
/// sides at once (a closed month, the whole-day shift rules) - the same refusals a save would hit.
export async function getRoleEntryStatus(role: Role, entryDate: Date, shift: Shift) {
  const col = columnFor(role);
  const [online, offline, closedReason] = await Promise.all([
    getClosureStatus(entryDate, shift, "ONLINE"),
    getClosureStatus(entryDate, shift, "OFFLINE"),
    periodClosedReason(entryDate, shift),
  ]);
  const describe = (s: typeof online) => ({ locked: s.locked, blockedBy: s.entryBlockedBy ?? null });
  return { column: col.label, closedReason, ONLINE: describe(online), OFFLINE: describe(offline) };
}
