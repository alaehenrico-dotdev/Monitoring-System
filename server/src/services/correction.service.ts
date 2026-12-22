import { CorrectionStatus, Prisma, Shift, StockLocation } from "@prisma/client";
import { prisma, serializableTransaction, type Db } from "../lib/prisma";
import { HttpError } from "../utils/HttpError";
import { toNum } from "../utils/stockMath";
import { recordChange } from "./changeLog.service";
import { runAsAdjustment } from "./dayLock.service";
import { saveOnlineEntry } from "./dailyOnlineStock.service";
import { saveOfflineEntry } from "./dailyOfflineStock.service";
import { propagateOpeningStock, saveManualCount } from "./manualCounts.service";
import { STALE_OPENING_FIELD } from "./staleOpening.service";
import { refreshFrozenSnapshots } from "./snapshotRefresh.service";
import { broadcastRealtimeEvent, SCOPES } from "../lib/realtime";
import { dailyOnlineStockRepository } from "../repositories/dailyOnlineStockRepository";
import { dailyOfflineStockRepository } from "../repositories/dailyOfflineStockRepository";
import { previousPeriod } from "../utils/shift";
import { toDateOnlyString } from "../utils/date";

const CORRECTIONS_TABLE = "correction_requests";

/// Which figures a correction may name. Derived columns (remaining stock,
/// variance, ...) are deliberately absent: they follow from these.
const CORRECTABLE_FIELDS: Record<string, readonly string[]> = {
  daily_online_stock: ["stockInOffToOl", "stockOutOlToOff", "productionIn", "fulfillmentOut", "rts"],
  daily_offline_stock: ["stockInOlToOff", "stockOutOffToOl", "productionIn", "delivery1", "delivery2", "delivery3", "delivery4", "delivery5", "backloads", "upsellOut"],
  manual_counts: ["manualCount"],
};

export interface CorrectionInput {
  tableName: string;
  recordId: number;
  field: string;
  proposedValue: number;
  reason: string;
}

interface RecordSnapshot {
  productId: number;
  entryDate: Date;
  shift: Shift;
  location?: StockLocation;
  value: number;
  createdAt: Date;
}

async function loadRecord(tableName: string, recordId: number, field: string, db: Db): Promise<RecordSnapshot> {
  const missing = () => HttpError.notFound("That record no longer exists.");
  if (tableName === "daily_online_stock") {
    const r = await db.dailyOnlineStock.findUnique({ where: { id: recordId } });
    if (!r) throw missing();
    return { productId: r.productId, entryDate: r.entryDate, shift: r.shift, createdAt: r.createdAt, value: toNum((r as Record<string, unknown>)[field] as never) };
  }
  if (tableName === "daily_offline_stock") {
    const r = await db.dailyOfflineStock.findUnique({ where: { id: recordId } });
    if (!r) throw missing();
    return { productId: r.productId, entryDate: r.entryDate, shift: r.shift, createdAt: r.createdAt, value: toNum((r as Record<string, unknown>)[field] as never) };
  }
  const r = await db.manualCount.findUnique({ where: { id: recordId } });
  if (!r) throw missing();
  return { productId: r.productId, entryDate: r.entryDate, shift: r.shift, location: r.location, createdAt: r.createdAt, value: toNum(r.manualCount) };
}

export async function requestCorrection(input: CorrectionInput, userId?: number) {
  const allowed = CORRECTABLE_FIELDS[input.tableName];
  if (!allowed || !allowed.includes(input.field)) throw HttpError.badRequest("That figure can't be corrected this way.");
  // Checked and filed in one serializable transaction, so two people asking at the same
  // moment cannot both find no pending request and file two.
  const created = await serializableTransaction(async (tx) => {
    const snap = await loadRecord(input.tableName, input.recordId, input.field, tx);
    if (snap.value === input.proposedValue) throw HttpError.badRequest("The proposed value is the same as the current one.");
    const pending = await tx.correctionRequest.findFirst({
      where: { tableName: input.tableName, recordId: input.recordId, field: input.field, status: CorrectionStatus.PENDING },
      select: { id: true },
    });
    if (pending) throw HttpError.conflict("There is already a pending correction for that figure.");

    const created = await tx.correctionRequest.create({
      data: {
        tableName: input.tableName,
        recordId: input.recordId,
        field: input.field,
        beforeValue: String(snap.value),
        proposedValue: String(input.proposedValue),
        reason: input.reason,
        requestedById: userId ?? null,
        events: { create: { event: "REQUESTED", byId: userId ?? null, note: input.reason } },
      },
    });
    await recordChange(
      { tableName: CORRECTIONS_TABLE, recordId: created.id, action: "CREATE", changedById: userId, newValue: created },
      tx,
    );
    return created;
  });
  broadcastRealtimeEvent(SCOPES.corrections);
  return created;
}

async function loadPending(id: number, db: Db) {
  const req = await db.correctionRequest.findUnique({ where: { id } });
  if (!req) throw HttpError.notFound("Correction request not found.");
  if (req.status !== CorrectionStatus.PENDING) throw HttpError.conflict(`That request was already ${req.status.toLowerCase()}.`);
  return req;
}

/// Re-derives one finished row's opening stock from what actually carries into
/// it (a stale-opening request - see staleOpening.service.ts). The figure is
/// computed now, not replayed from the request, and written by the same
/// carry-forward walk as any other, so it is never pinned as a typed opening.
///
/// Which walk depends on what filed the request. An entry save ignores a count published after
/// the row was first saved; publishing an audit (audit rule 5) does not. Walking the first way
/// for a request the second one filed finds nothing to change, so the approval did nothing and
/// the opening stayed wrong while the queue said "approved". The figure asked for tells them
/// apart, and an approval that would otherwise change nothing follows the audit.
async function applyStaleOpening(tableName: string, recordId: number, proposed: number, snap: RecordSnapshot, userId: number | undefined, tx: Db) {
  const location = tableName === "daily_online_stock" ? "ONLINE" : "OFFLINE";
  const repo = location === "ONLINE" ? dailyOnlineStockRepository : dailyOfflineStockRepository;
  const carried = await repo.getOpeningStock(snap.productId, snap.entryDate, snap.shift, tx, snap.createdAt);
  const audited = await repo.getOpeningStock(snap.productId, snap.entryDate, snap.shift, tx);
  const followsAudit = audited !== carried && (audited === proposed || carried === snap.value);
  await propagateOpeningStock(snap.productId, snap.entryDate, snap.shift, location, userId, tx, undefined, {
    from: previousPeriod(snap.entryDate, snap.shift),
    approvedRowId: recordId,
    ...(followsAudit ? { reachSaved: true } : {}),
  });
}

/// Applies the figure through the normal save service - same validation, same
/// before/after change-log row, same carry-forward - but flagged as an
/// adjustment so a closed day accepts it. The request itself keeps who asked,
/// who approved, the value before and the value written.
///
/// The approval covers that one figure. Later finished days whose opening
/// stock would move are held for their own approval, unless `cascade` says the
/// approver accepts those consequences too (the Corrections screen shows them
/// first). Either way the frozen Daily Report of every day written to is
/// re-saved, so a finished day never keeps reporting figures its ledger no
/// longer has.
///
/// The figure and the request's status are written in ONE serializable transaction that re-reads
/// the request first: approving and rejecting at the same moment can never leave a "rejected"
/// request whose figure was applied, or apply it twice.
export async function approveCorrection(id: number, note: string | undefined, userId?: number, opts: { cascade?: boolean } = {}) {
  const { updated, entryDate, tableName } = await runAsAdjustment(
    () =>
      serializableTransaction(async (tx) => {
        const req = await loadPending(id, tx);
        const snap = await loadRecord(req.tableName, req.recordId, req.field, tx);
        const value = Number(req.proposedValue);

        if (req.field === STALE_OPENING_FIELD) {
          await applyStaleOpening(req.tableName, req.recordId, value, snap, userId, tx);
        } else if (req.tableName === "daily_online_stock") {
          await saveOnlineEntry(snap.productId, snap.entryDate, snap.shift, { [req.field]: value }, userId, tx);
        } else if (req.tableName === "daily_offline_stock") {
          await saveOfflineEntry(snap.productId, snap.entryDate, snap.shift, { [req.field]: value }, userId, tx);
        } else {
          await saveManualCount(snap.productId, snap.entryDate, snap.shift, snap.location!, value, userId, undefined, tx);
        }

        const updated = await tx.correctionRequest.update({
          where: { id },
          data: {
            status: CorrectionStatus.APPROVED,
            reviewedById: userId ?? null,
            reviewedAt: new Date(),
            reviewNote: note ?? null,
            appliedBefore: String(snap.value),
            events: { create: { event: "APPROVED", byId: userId ?? null, note: note ?? null } },
          },
        });
        await recordChange(
          { tableName: CORRECTIONS_TABLE, recordId: id, action: "UPDATE", changedById: userId, oldValue: req, newValue: updated },
          tx,
        );
        return { updated, entryDate: snap.entryDate, tableName: req.tableName };
      }),
    { cascade: opts.cascade },
  );
  // After the commit, so whoever refetches sees both the new figure and the decided request.
  const figures = tableName === "daily_online_stock" ? SCOPES.online : tableName === "daily_offline_stock" ? SCOPES.offline : SCOPES.audit;
  broadcastRealtimeEvent([...new Set([...figures, ...SCOPES.corrections])]);

  let refreshed: Date[];
  try {
    refreshed = await refreshFrozenSnapshots(entryDate, { cascade: opts.cascade, userId });
  } catch (err) {
    // The correction itself is committed; say exactly what is left to do.
    console.error("Correction applied, but its saved Daily Report was not refreshed:", err);
    throw new HttpError(500, `The correction was applied, but the saved Daily Report for ${toDateOnlyString(entryDate)} could not be refreshed. Unlock and finish that day again to refresh it.`);
  }
  return { ...updated, snapshotsRefreshed: refreshed.map(toDateOnlyString) };
}

export async function rejectCorrection(id: number, note: string, userId?: number) {
  const rejected = await serializableTransaction(async (tx) => {
    const req = await loadPending(id, tx);
    const updated = await tx.correctionRequest.update({
      where: { id },
      data: {
        status: CorrectionStatus.REJECTED,
        reviewedById: userId ?? null,
        reviewedAt: new Date(),
        reviewNote: note,
        events: { create: { event: "REJECTED", byId: userId ?? null, note } },
      },
    });
    await recordChange(
      { tableName: CORRECTIONS_TABLE, recordId: id, action: "UPDATE", changedById: userId, oldValue: req, newValue: updated },
      tx,
    );
    return updated;
  });
  broadcastRealtimeEvent(SCOPES.corrections);
  return rejected;
}

const personSelect = { select: { id: true, name: true, username: true } } as const;

export async function listCorrections(opts: { status?: CorrectionStatus; limit: number; offset: number; requestedById?: number }) {
  const where: Prisma.CorrectionRequestWhereInput = {
    ...(opts.status ? { status: opts.status } : {}),
    ...(opts.requestedById ? { requestedById: opts.requestedById } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.correctionRequest.findMany({
      where,
      include: { requestedBy: personSelect, reviewedBy: personSelect, events: { include: { by: personSelect }, orderBy: { id: "asc" } } },
      orderBy: { id: "desc" },
      skip: opts.offset,
      take: opts.limit,
    }),
    prisma.correctionRequest.count({ where }),
  ]);
  return { items, total };
}

export function countPendingCorrections() {
  return prisma.correctionRequest.count({ where: { status: CorrectionStatus.PENDING } });
}
