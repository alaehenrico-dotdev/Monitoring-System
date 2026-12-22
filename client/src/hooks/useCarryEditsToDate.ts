import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Shift } from "../types";
import { ENTRY_PREFIX } from "../utils/unsavedWork";
import { EXTRA_COLUMNS_PREFIX, MAX_EXTRAS_PER_COLUMN, parseExtraColumnKey, type ExtraColumnsByKey } from "./useExtraColumns";

const BASELINE_PREFIX = "ala-eh-baseline:";
const extraColumnsKey = (pendingKey: string) => EXTRA_COLUMNS_PREFIX + pendingKey.slice(ENTRY_PREFIX.length);

/// The added columns ("+1") the moved edits need on the new sheet. Amounts that do not add up to
/// their column's own staged total are taken out of `moved` instead: they belong to figures saved on
/// the old date (an amount left unchanged there is not staged), and the server stores the sum of the
/// amounts, so sending them would replace the total the encoder is looking at.
function takeExtraColumns(moved: Record<string, Record<string, number>>): ExtraColumnsByKey {
  const slotsByMain = new Map<string, Set<number>>();
  for (const cols of Object.values(moved)) {
    const amounts = new Map<string, { key: string; slot: number }[]>();
    for (const key of Object.keys(cols)) {
      const parsed = parseExtraColumnKey(key);
      if (parsed) amounts.set(parsed.mainKey, [...(amounts.get(parsed.mainKey) ?? []), { key, slot: parsed.slot }]);
    }
    for (const [mainKey, list] of amounts) {
      const sum = list.reduce((n, a) => n + cols[a.key], 0);
      if (cols[mainKey] !== undefined && Math.abs(sum - cols[mainKey]) < 0.005) {
        const slots = slotsByMain.get(mainKey) ?? new Set<number>();
        for (const a of list) slots.add(a.slot);
        slotsByMain.set(mainKey, slots);
      } else for (const a of list) delete cols[a.key];
    }
  }
  return Object.fromEntries([...slotsByMain].map(([k, slots]) => [k, [...slots]]));
}

/// Moves the staged edits stored under one sheet key to another (the new sheet's own staged edits
/// stay; on the same cell the moved value wins), with the added columns they were typed into. Baselines are dropped: they describe the old
/// date's saved values, and an edit with no baseline is simply never flagged as a conflict.
export function moveStagedEdits(fromKey: string, toKey: string): void {
  try {
    const moved = JSON.parse(sessionStorage.getItem(fromKey) ?? "{}") as Record<string, Record<string, number>>;
    const existing = JSON.parse(sessionStorage.getItem(toKey) ?? "{}") as Record<string, Record<string, number>>;
    const extras = takeExtraColumns(moved);
    const merged = { ...existing };
    for (const [pid, cols] of Object.entries(moved)) if (Object.keys(cols).length > 0) merged[pid] = { ...(merged[pid] ?? {}), ...cols };
    const extrasThere = JSON.parse(sessionStorage.getItem(extraColumnsKey(toKey)) ?? "{}") as ExtraColumnsByKey;
    for (const [mainKey, slots] of Object.entries(extras))
      extrasThere[mainKey] = [...new Set([...(extrasThere[mainKey] ?? []), ...slots])].sort((a, b) => a - b).slice(0, MAX_EXTRAS_PER_COLUMN);
    sessionStorage.setItem(toKey, JSON.stringify(merged));
    if (Object.keys(extrasThere).length > 0) sessionStorage.setItem(extraColumnsKey(toKey), JSON.stringify(extrasThere));
    sessionStorage.removeItem(fromKey);
    sessionStorage.removeItem(extraColumnsKey(fromKey));
    sessionStorage.removeItem(BASELINE_PREFIX + fromKey);
    sessionStorage.removeItem(BASELINE_PREFIX + toKey);
  } catch {
    // Best effort - without storage the edits just stay with the old date.
  }
}

/**
 * The Save review's "Change date": the staged edits follow the newly picked date instead of staying
 * behind on the old one, and the Save review reopens there once that sheet has loaded. Only armed
 * by that button - a click anywhere outside the date picker disarms it, so an ordinary date change
 * later never carries edits along.
 */
export function useCarryEditsToDate({
  storagePrefix,
  date,
  shift,
  setDate,
  loaded,
  hasPending,
  openReview,
}: {
  /// e.g. "ala-eh-pending:online" - the key is `${storagePrefix}:${date}:${shift}`.
  storagePrefix: string;
  date: string;
  shift: Shift;
  setDate: (d: string) => void;
  loaded: boolean;
  hasPending: boolean;
  openReview: () => void;
}) {
  const [armed, setArmed] = useState(false);
  const [reopen, setReopen] = useState(false);
  const from = useRef({ date, shift });
  // Latest callback without making the effects below re-run on every render of the page.
  const openRef = useRef(openReview);
  // Refs are written after render, not during it. This effect is declared first, so it has run before
  // the ones below read the refs, and before any click handler does.
  useEffect(() => {
    from.current = { date, shift };
    openRef.current = openReview;
  });

  useEffect(() => {
    if (!armed) return;
    function onClick(e: MouseEvent) {
      const t = e.target as Element | null;
      if (!t?.closest?.(".ae-datestep, .ae-datepicker")) setArmed(false);
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [armed]);

  useEffect(() => {
    if (reopen && loaded && hasPending) {
      setReopen(false);
      openRef.current();
    }
  }, [reopen, loaded, hasPending]);

  const changeDate = useCallback(
    (d: string) => {
      if (armed && d !== from.current.date) {
        const { date: fd, shift: fs } = from.current;
        moveStagedEdits(`${storagePrefix}:${fd}:${fs}`, `${storagePrefix}:${d}:${fs}`);
        setReopen(true);
      }
      setArmed(false);
      setDate(d);
    },
    [armed, storagePrefix, setDate],
  );

  const arm = useCallback(() => setArmed(true), []);
  return useMemo(() => ({ arm, changeDate }), [arm, changeDate]);
}
