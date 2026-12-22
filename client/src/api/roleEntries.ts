import { http } from "./http";
import type { Shift } from "../types";

/// A movement role's own page (Production first): the amounts it entered, and whether the shift can
/// take more. See server/src/services/roleEntry.service.ts.

export type RoleEntryLocation = "ONLINE" | "OFFLINE";

export interface RoleEntry {
  id: number;
  role: string;
  location: RoleEntryLocation;
  product: { id: number; name: string; sku: string | null; unit: string };
  /// Decimal columns arrive as strings.
  quantity: string;
  entryDate: string;
  shift: Shift;
  createdAt: string;
}

export interface RoleEntrySideStatus {
  locked: boolean;
  blockedBy: { entryDate: string; shift: Shift } | null;
}

export interface RoleEntryStatus {
  column: string;
  /// Set when the period refuses entries on both sides at once (a closed month, the whole-day shift
  /// rules): the message a save would get.
  closedReason?: string | null;
  ONLINE: RoleEntrySideStatus;
  OFFLINE: RoleEntrySideStatus;
}

export const getRoleEntryStatus = (date: string, shift: Shift) =>
  http.get<RoleEntryStatus>(`/role-entries/status?date=${date}&shift=${shift}`);

export const listMyRoleEntries = (date: string, shift: Shift) =>
  http.get<RoleEntry[]>(`/role-entries/mine?date=${date}&shift=${shift}`);

/// `batchId` identifies one batch, so two real batches of the same product and amount are two
/// requests, while a retry of one batch (after a timeout) is the same request. It is also the
/// Idempotency-Key, together with the amount (a corrected amount is a different request), so the
/// retry is recognised even after the page was reloaded. The server ignores the field itself.
export const addRoleEntry = (data: {
  location: RoleEntryLocation;
  productId: number;
  quantity: number;
  date: string;
  shift: Shift;
  batchId: string;
}) => http.post<RoleEntry>("/role-entries", data, `${data.batchId}-${String(data.quantity).replace(".", "_")}`);
