import type { Shift } from "../types";

/// What the Production page has typed but not saved, and the batch id of each box whose save was
/// never confirmed. Kept in sessionStorage per person and sheet, so opening another page, signing
/// in again after the session ends, or a reload does not lose the amounts - or the ids that stop a
/// retried batch from being added twice. Best effort: blocked storage just means it is not kept.
export interface ProductionDraft {
  draft: Record<string, string>;
  batchIds: Record<string, string>;
}

const PREFIX = "ae:production-draft:";

export const productionDraftKey = (userId: number, date: string, shift: Shift) => `${PREFIX}${userId}:${date}:${shift}`;

const strings = (v: unknown): Record<string, string> =>
  typeof v === "object" && v !== null ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string")) : {};

export function loadProductionDraft(key: string | null): ProductionDraft {
  try {
    const raw = key === null ? null : (JSON.parse(sessionStorage.getItem(key) ?? "null") as Partial<ProductionDraft> | null);
    return { draft: strings(raw?.draft), batchIds: strings(raw?.batchIds) };
  } catch {
    return { draft: {}, batchIds: {} };
  }
}

export function saveProductionDraft(key: string | null, value: ProductionDraft): void {
  if (key === null) return;
  try {
    const draft = Object.fromEntries(Object.entries(value.draft).filter(([, v]) => v !== ""));
    if (Object.keys(draft).length === 0) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify({ draft, batchIds: value.batchIds }));
  } catch {
    // Best effort.
  }
}

/// Everyone's, for Data Reset and Restore.
export function clearProductionDrafts(): void {
  try {
    for (const k of Object.keys(sessionStorage)) if (k.startsWith(PREFIX)) sessionStorage.removeItem(k);
  } catch {
    // Best effort.
  }
}
