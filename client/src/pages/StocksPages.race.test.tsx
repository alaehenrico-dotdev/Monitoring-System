import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const api = vi.hoisted(() => ({ getTotalStocks: vi.fn() }));
vi.mock("../api/totalStocks", () => api);
vi.mock("../context/RealtimeContext", () => ({ useRealtimeVersion: () => 0 }));
vi.mock("../hooks/useTopProgress", () => ({ useTopProgress: () => ({ start: vi.fn(), done: vi.fn(), fail: vi.fn(), set: vi.fn(), track: (fn: () => unknown) => fn() }) }));
vi.mock("../context/AuthContext", () => ({ useAuth: () => ({ user: { id: 1, role: "SUPERVISOR_ADMIN" } }), useOptionalAuth: () => null }));
vi.mock("../components/PageHeader", () => ({ PageHeader: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("../components/TotalStocksTable", () => ({
  TotalStocksTable: ({ rows }: { rows: { product: { name: string } }[] | null }) => <ul>{rows?.map((r) => <li key={r.product.name}>{r.product.name}</li>)}</ul>,
}));

import { TotalStocksPage } from "./TotalStocksPage";
import { CriticalStocksPage } from "./CriticalStocksPage";

const row = (name: string) => ({
  product: { id: 1, sku: "A1", name, category: "Class A", unit: "pc", isActive: true, lowStockThreshold: 100 },
  onlineRemainingStock: 1,
  offlineRemainingStock: 1,
  totalRemainingStock: 2,
  totalManualCount: null,
  totalVariance: null,
});
let replies: { ok: (rows: unknown[]) => void; fail: (e: Error) => void }[] = [];

beforeEach(() => {
  localStorage.clear();
  replies = [];
  api.getTotalStocks.mockImplementation(() => new Promise((ok, fail) => replies.push({ ok, fail })));
});

describe.each([
  ["Total Stocks", TotalStocksPage],
  ["Critical Stocks", CriticalStocksPage],
])("%s, stepping to another date before the first one answered", (_name, Page) => {
  const stepBack = async () => {
    render(
      <MemoryRouter>
        <Page />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    await act(async () => replies[1].ok([row("Second date")]));
  };

  it("never shows the first date's figures under the second", async () => {
    await stepBack();
    await act(async () => replies[0].ok([row("First date")]));
    expect(screen.getByText("Second date")).toBeTruthy();
    expect(screen.queryByText("First date")).toBeNull();
  });

  it("nor its error", async () => {
    await stepBack();
    await act(async () => replies[0].fail(new Error("first date failed")));
    expect(screen.queryByText(/first date failed/)).toBeNull();
  });
});
