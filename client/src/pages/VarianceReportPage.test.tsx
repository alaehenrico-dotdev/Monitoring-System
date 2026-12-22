import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const api = vi.hoisted(() => ({ getVarianceReport: vi.fn() }));
vi.mock("../api/manualCounts", () => api);
const live = vi.hoisted(() => ({ version: 0 }));
vi.mock("../context/RealtimeContext", () => ({ useRealtimeVersion: () => live.version }));
vi.mock("../api/reportHistory", () => ({ recordReportHistory: vi.fn().mockResolvedValue({}) }));
vi.mock("../components/PageHeader", () => ({ PageHeader: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("../hooks/useTopProgress", () => ({ useTopProgress: () => ({ track: (fn: () => unknown) => fn() }) }));
// 12:30am: the Night sheet still belongs to the day before.
vi.mock("../utils/shift", async (orig) => ({
  ...(await orig<typeof import("../utils/shift")>()),
  getCurrentShiftAndDate: () => ({ date: DATE, shift: "NIGHT" }),
}));

import { VarianceReportPage } from "./VarianceReportPage";

const DATE = "2026-12-01";
const row = (name: string) => ({
  id: 1,
  entryDate: `${DATE}T00:00:00.000Z`,
  location: "ONLINE",
  systemRemainingStock: "10",
  manualCount: "8",
  variance: "-2",
  remarks: null,
  product: { sku: "A1", name, category: "Sauces" },
  countedBy: { name: "Ana" },
});
const page = () => (
  <MemoryRouter>
    <VarianceReportPage />
  </MemoryRouter>
);
async function openWithReport() {
  api.getVarianceReport.mockResolvedValueOnce([row("Soy Sauce")]);
  const view = render(page());
  fireEvent.click(screen.getByRole("button", { name: /Run report/ }));
  await screen.findByText("Soy Sauce");
  return async () => {
    live.version++;
    view.rerender(page());
    await act(async () => {});
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  live.version = 0;
});

describe("VarianceReportPage", () => {
  it("opens on the business date, not the calendar one", async () => {
    await openWithReport();
    expect(api.getVarianceReport).toHaveBeenCalledWith(expect.objectContaining({ startDate: DATE, endDate: DATE }));
  });

  describe("a live refresh nobody asked for", () => {
    it("swaps in the new figures without taking the report away first", async () => {
      const tick = await openWithReport();
      let answer = (_: unknown[]) => {};
      api.getVarianceReport.mockReturnValueOnce(new Promise((r) => (answer = r)));
      await tick();
      expect(screen.getByText("Soy Sauce")).toBeTruthy();
      await act(async () => answer([row("Vinegar")]));
      expect(screen.getByText("Vinegar")).toBeTruthy();
    });

    it("keeps the report, says nothing, and tries again next time when it fails", async () => {
      const tick = await openWithReport();
      api.getVarianceReport.mockRejectedValueOnce(new Error("Request timed out"));
      await tick();
      expect(screen.getByText("Soy Sauce")).toBeTruthy();
      expect(screen.queryByText(/timed out/)).toBeNull();
      api.getVarianceReport.mockResolvedValueOnce([row("Vinegar")]);
      await tick();
      await waitFor(() => expect(screen.getByText("Vinegar")).toBeTruthy());
    });

    it("never opens a dialog, for unsaved edits or for an empty day", async () => {
      const tick = await openWithReport();
      sessionStorage.setItem(`ala-eh-pending:online:${DATE}:NIGHT`, JSON.stringify({ 1: { rts: 1 } }));
      await tick();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByText("Soy Sauce")).toBeTruthy();
      sessionStorage.clear();
      api.getVarianceReport.mockResolvedValueOnce([]);
      await tick();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByText("Soy Sauce")).toBeNull();
    });
  });
});
