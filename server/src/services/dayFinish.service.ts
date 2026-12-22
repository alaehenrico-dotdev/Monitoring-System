import { Shift } from "@prisma/client";
import { prisma, serializableTransaction } from "../lib/prisma";
import { HttpError } from "../utils/HttpError";
import { backoffMs, sleep } from "../utils/resilience";
import { broadcastRealtimeEvent } from "../lib/realtime";
import { assertEarlierDaysFinished, closePeriod, finishState, isSideLocked, otherLocation, type EntryLocation } from "./dayLock.service";
import { buildDailyReport } from "./reports.service";
import { saveSnapshot } from "./dailyReportSnapshot.service";
import { notifyDailyReportSaved } from "../lib/reportSaved";
import { recordReportHistoryIn } from "./reportHistory.service";
import { toDateOnlyString } from "../utils/date";
import { describeNegatives, findNegativeRows } from "./negativeStock.service";
import { logSystemEvent } from "./changeLog.service";

/// The shortest reason a supervisor may give when signing off negative stock.
const MIN_SIGNOFF_REASON = 3;

/// How often finishing starts over because the day changed while it was being checked.
const FINISH_ATTEMPTS = 3;

/// What an encoder is about to lock by finishing a page, so the confirmation
/// can say so: how many products have saved entries in each grid, and which
/// pages are already finished. A grid with none is usually the other encoder
/// not being done yet. `alreadyFinished` is about `location` when given, and
/// about the whole shift (both pages) when not.
export async function getFinishSummary(entryDate: Date, shift: Shift, location?: EntryLocation) {
  const [online, offline, total, closure, negatives] = await Promise.all([
    prisma.dailyOnlineStock.count({ where: { entryDate, shift } }),
    prisma.dailyOfflineStock.count({ where: { entryDate, shift } }),
    prisma.product.count({ where: { isActive: true } }),
    prisma.dayClosure.findUnique({ where: { entryDate_shift: { entryDate, shift } } }),
    location ? findNegativeRows(entryDate, shift, location) : Promise.resolve([]),
  ]);
  const onlineLocked = closure?.onlineLocked ?? false;
  const offlineLocked = closure?.offlineLocked ?? false;
  return {
    online: { saved: online, total },
    offline: { saved: offline, total },
    /// Products below zero on the asked-about page. Finishing needs a supervisor's
    /// sign-off while there are any.
    negatives,
    onlineLocked,
    offlineLocked,
    alreadyFinished: location ? isSideLocked(closure, location) : onlineLocked && offlineLocked,
  };
}

/// How many products the checklist names before saying "and N more".
const CHECKLIST_NAMES = 10;

/// The rest of the pre-finish checklist for one page - what the summary's counts
/// cannot say: WHICH active products have no saved entry yet, and how many
/// saved products have no manual count for this shift. Neither blocks finishing
/// (counts are an audit, and a product can legitimately have no movement); they
/// are shown so a half-done sheet is noticed before it is locked.
export async function getFinishChecklist(entryDate: Date, shift: Shift, location: EntryLocation) {
  const saved = await (location === "ONLINE"
    ? prisma.dailyOnlineStock.findMany({ where: { entryDate, shift }, select: { productId: true } })
    : prisma.dailyOfflineStock.findMany({ where: { entryDate, shift }, select: { productId: true } }));
  const savedIds = new Set(saved.map((r) => r.productId));
  const [products, counted] = await Promise.all([
    prisma.product.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.manualCount.findMany({ where: { entryDate, shift, location }, select: { productId: true } }),
  ]);
  const countedIds = new Set(counted.map((c) => c.productId));
  const missing = products.filter((p) => !savedIds.has(p.id));
  return {
    missing: missing.slice(0, CHECKLIST_NAMES).map((p) => ({ productId: p.id, name: p.name })),
    missingCount: missing.length,
    /// Saved ACTIVE products with no manual count at this location for the shift
    /// (a deactivated product's row is not something anyone can still count).
    uncounted: products.filter((p) => savedIds.has(p.id) && !countedIds.has(p.id)).length,
  };
}

/**
 * The encoder's "Finish day" for ONE entry page (Online or Offline) of a date +
 * shift: freezes that page's grid only (Manual Counts stay open - see
 * assertPeriodOpen's `scope` - and so does the other page, whose own encoder
 * finishes it separately).
 *
 * The Daily Report snapshot is saved once the day is settled - the other page is
 * finished too, or has nothing saved at all - so it never captures a day that
 * is still being entered. It is saved in the same transaction as the lock, so
 * neither can exist without the other. Finishing the second page therefore
 * freezes the report, and until then the report stays live.
 *
 * Idempotent: finishing a page that is already locked changes nothing.
 *
 * Everything is decided from one state of the day: if the other page is finished, or
 * anything is saved, between the checks and the lock, it starts over. (Both encoders
 * finishing at the same moment used to each see the other page as open, so the day
 * ended up locked with no saved report.)
 */
export async function finishDay(
  entryDate: Date,
  shift: Shift,
  location: EntryLocation,
  userId?: number,
  /// A supervisor/admin may finish over negative stock by giving a reason.
  signOff: { allowed: boolean; reason?: string } = { allowed: false },
) {
  for (let attempt = 1; attempt <= FINISH_ATTEMPTS; attempt++) {
    const done = await tryFinishDay(entryDate, shift, location, userId, signOff);
    if (done) return done;
    if (attempt < FINISH_ATTEMPTS) await sleep(backoffMs(attempt, 60, 500));
  }
  throw HttpError.conflict("Entries for this day kept changing while it was being finished. Wait for the other saves to complete, then try again.");
}

/// One attempt; null when the day changed under it and nothing was locked.
async function tryFinishDay(
  entryDate: Date,
  shift: Shift,
  location: EntryLocation,
  userId: number | undefined,
  signOff: { allowed: boolean; reason?: string },
) {
  const today = { gte: entryDate, lte: entryDate };
  const state = await finishState(today);
  const summary = await getFinishSummary(entryDate, shift, location);
  if (summary.alreadyFinished) return { ...summary, finished: false };
  // Days are finished in order, per page.
  await assertEarlierDaysFinished(entryDate, prisma, location, "finish");
  const mine = location === "ONLINE" ? summary.online : summary.offline;
  if (mine.saved === 0) {
    const page = location === "ONLINE" ? "Online" : "Offline";
    throw HttpError.badRequest(`Nothing has been saved on the ${page} page for this shift yet, so there is nothing to finish.`);
  }

  // Negative stock is allowed while entering (an Out can come before its In) but
  // is not locked in silently: an encoder has to fix it, a supervisor may sign it off.
  let signedOff: string | null = null;
  if (summary.negatives.length > 0) {
    const what = `${summary.negatives.length} product${summary.negatives.length === 1 ? "" : "s"} end below zero stock: ${describeNegatives(summary.negatives)}.`;
    if (!signOff.allowed) {
      throw HttpError.conflict(`${what} Enter the missing In figures, or ask a supervisor to sign off before finishing.`, { negatives: summary.negatives });
    }
    const reason = signOff.reason?.trim() ?? "";
    if (reason.length < MIN_SIGNOFF_REASON) {
      throw HttpError.badRequest(`${what} Give a reason to sign off finishing with negative stock.`, { negatives: summary.negatives });
    }
    signedOff = reason;
  }

  const other = otherLocation(location);
  const otherSaved = (other === "ONLINE" ? summary.online : summary.offline).saved;
  const otherLocked = other === "ONLINE" ? summary.onlineLocked : summary.offlineLocked;
  const settled = otherLocked || otherSaved === 0;

  // The snapshot is built before the transaction (it only reads).
  const report = settled ? await buildDailyReport(entryDate) : null;
  const locked = await serializableTransaction(async (tx) => {
    if ((await finishState(today, tx)) !== state) return false;
    await closePeriod(entryDate, shift, { entriesOnly: true, userId, location }, tx);
    if (!report) return true;
    await saveSnapshot(entryDate, report, userId, tx);
    // The saved report is listed in Daily Report History (and the Change Log),
    // where it can be opened and downloaded again at any time.
    const day = toDateOnlyString(entryDate);
    await recordReportHistoryIn(
      tx,
      { type: "Daily Report", scope: day, route: `/daily-report?history=1&date=${day}`, section: "all" },
      userId,
    );
    return true;
  });
  if (!locked) return null;
  if (signedOff !== null) {
    await logSystemEvent(
      "negative_stock_signoff",
      { entryDate: toDateOnlyString(entryDate), shift, location, reason: signedOff, products: summary.negatives.map((n) => ({ productId: n.productId, remainingStock: n.remainingStock })) },
      userId,
    );
  }
  broadcastRealtimeEvent();
  // The saved report goes to Google Drive too, if connected - after the commit,
  // so what is uploaded is exactly what was saved.
  if (report) notifyDailyReportSaved(entryDate);
  return {
    ...summary,
    onlineLocked: location === "ONLINE" ? true : summary.onlineLocked,
    offlineLocked: location === "OFFLINE" ? true : summary.offlineLocked,
    alreadyFinished: true,
    finished: true,
    reportSaved: settled,
  };
}
