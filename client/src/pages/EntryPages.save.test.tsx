import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const online = vi.hoisted(() => ({ getOnlineGrid: vi.fn(), saveOnlineEntry: vi.fn() }));
const offline = vi.hoisted(() => ({ getOfflineGrid: vi.fn(), saveOfflineEntry: vi.fn() }));
vi.mock("../api/onlineStock", () => online);
vi.mock("../api/offlineStock", () => offline);
vi.mock("../api/manualCounts", () => ({ saveManualCount: vi.fn() }));
vi.mock("../context/AuthContext", () => ({ useAuth: () => ({ user: { id: 1, role: "ENCODER" } }) }));
vi.mock("../context/RealtimeContext", () => ({ useRealtimeVersion: () => 0 }));
vi.mock("../hooks/useTopProgress", () => ({ useTopProgress: () => ({ track: (fn: () => unknown) => fn() }) }));
vi.mock("../hooks/useOnlineStatus", () => ({ useOnlineStatus: () => ({ online: true, reconnects: 0 }) }));
vi.mock("../hooks/useDayLock", () => ({ useDayLock: () => ({ locked: false, closure: null, blockedBy: null, entryBlockedBy: null, refresh: vi.fn() }) }));
vi.mock("../hooks/useOpeningBreaks", () => ({ useOpeningBreaks: () => new Map() }));
vi.mock("../hooks/useExtraLabels", () => ({ useExtraLabels: () => ({ names: {}, flush: async () => {}, clear: vi.fn(), change: vi.fn(), commit: vi.fn() }) }));
// Only the save itself is under test: the edit is staged through storage.
vi.mock("../components/PageHeader", () => ({ PageHeader: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("../components/StockGrid", () => ({ StockGrid: () => <div>grid</div> }));
vi.mock("../components/EntryToolbar", () => ({
  EntryToolbar: (p: { onSave: () => void; onShiftChange: (s: string) => void; shift: string; saveState: string }) => (
    <div>
      <button onClick={p.onSave}>Open review</button>
      <button onClick={() => p.onShiftChange(p.shift === "NIGHT" ? "MORNING" : "NIGHT")}>Other shift</button>
      <output>{p.saveState}</output>
    </div>
  ),
}));

import { OnlineEntryPage } from "./OnlineEntryPage";
import { OfflineEntryPage } from "./OfflineEntryPage";
import { getCurrentShiftAndDate } from "../utils/shift";

const row = () => ({
  product: { id: 1, sku: "A1", name: "Soy Sauce", category: "Sauces", unit: "pc", isActive: true, sortOrder: 1 },
  entry: { id: 9, productId: 1, openingStock: 100, remainingStock: 100 },
  isSaved: true,
});

describe.each([
  ["online", OnlineEntryPage, online.getOnlineGrid, online.saveOnlineEntry, offline.getOfflineGrid],
  ["offline", OfflineEntryPage, offline.getOfflineGrid, offline.saveOfflineEntry, online.getOnlineGrid],
])("saving the %s sheet", (name, Page, getGrid, saveEntry, getOther) => {
  const { date, shift } = getCurrentShiftAndDate();
  const key = `ala-eh-pending:${name}:${date}:${shift}`;
  // The re-reads made just before saving, held until the test answers them.
  let checks: (() => void)[] = [];

  beforeEach(async () => {
    vi.clearAllMocks();
    checks = [];
    localStorage.clear();
    sessionStorage.clear();
    sessionStorage.setItem(key, JSON.stringify({ 1: { openingStock: 120 } }));
    getGrid.mockImplementation(async () => [row()]);
    getOther.mockImplementation(async () => [row()]);
    saveEntry.mockImplementation(async () => ({ ...row().entry, openingStock: 120, remainingStock: 120 }));
    render(
      <MemoryRouter>
        <Page />
      </MemoryRouter>,
    );
    await screen.findByText("grid");
    fireEvent.click(screen.getByRole("button", { name: "Open review" }));
    getGrid.mockImplementation(() => new Promise((ok) => checks.push(() => ok([row()]))));
  });

  it("sends each product once when Save is clicked twice", async () => {
    const save = await screen.findByRole("button", { name: "Save (1)" });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(checks.length).toBeGreaterThan(0));
    await act(async () => checks.forEach((answer) => answer()));
    await waitFor(() => expect(document.querySelector("output")!.textContent).toBe("saved"));
    expect(saveEntry).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  it("saves nothing, and keeps the edit, when the sheet changed during the check", async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Save (1)" }));
    await waitFor(() => expect(checks.length).toBeGreaterThan(0));
    getGrid.mockImplementation(async () => [row()]);
    fireEvent.click(screen.getByRole("button", { name: "Other shift" }));
    await act(async () => checks.forEach((answer) => answer()));
    expect(saveEntry).not.toHaveBeenCalled();
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual({ 1: { openingStock: 120 } });
  });
});
