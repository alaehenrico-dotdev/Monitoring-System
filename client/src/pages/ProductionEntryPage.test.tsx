import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  listProducts: vi.fn(),
  getRoleEntryStatus: vi.fn(),
  listMyRoleEntries: vi.fn(),
  addRoleEntry: vi.fn(),
}));

vi.mock("../api/products", () => ({ listProducts: api.listProducts }));
vi.mock("../api/roleEntries", () => ({
  getRoleEntryStatus: api.getRoleEntryStatus,
  listMyRoleEntries: api.listMyRoleEntries,
  addRoleEntry: api.addRoleEntry,
}));
vi.mock("../context/RealtimeContext", () => ({ useRealtimeVersion: () => 0 }));
vi.mock("../context/AuthContext", () => ({ useOptionalAuth: () => ({ user: { id: auth.id, role: "PRODUCTION" } }) }));
const auth = vi.hoisted(() => ({ id: 5 }));
// The real header needs the whole app shell; what matters is that its badge and toolbar render.
vi.mock("../components/PageHeader", () => ({
  PageHeader: ({ title, badges, children }: { title: ReactNode; badges?: ReactNode; children?: ReactNode }) => (
    <div>
      <h1>{title}</h1>
      {badges}
      {children}
    </div>
  ),
}));
vi.mock("../utils/shift", async (orig) => ({
  ...(await orig<typeof import("../utils/shift")>()),
  getCurrentShiftAndDate: () => ({ date: "2026-11-28", shift: "NIGHT" }),
}));

import { ProductionEntryPage } from "./ProductionEntryPage";

const open = { column: "Production (In)", ONLINE: { locked: false, blockedBy: null }, OFFLINE: { locked: false, blockedBy: null } };
const P = (id: number, sku: string, name: string, category: string) => ({ id, sku, name, category, unit: "bottle", isActive: true, sortOrder: id, lowStockThreshold: null });
const LIST = [P(1, "AFP001", "Special", "Premium"), P(2, "AFP002", "Fish Sauce", "Premium"), P(3, "AFP007", "Sweet A", "Class A")];

const expandAll = () => fireEvent.click(screen.getAllByRole("button", { name: /Expand all categories/ })[0]);
const box = (name: string) => screen.getByLabelText(`Produced: ${name}`) as HTMLInputElement;
const saveButton = () => screen.getAllByRole("button", { name: /^Save/ })[0];

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  auth.id = 5;
  Element.prototype.scrollIntoView = vi.fn();
  api.listProducts.mockResolvedValue(LIST);
  api.getRoleEntryStatus.mockResolvedValue(open);
  api.listMyRoleEntries.mockResolvedValue([]);
  api.addRoleEntry.mockResolvedValue({});
});

async function openPage() {
  const page = render(<ProductionEntryPage />);
  await screen.findByText("Premium");
  expandAll();
  return page;
}

describe("ProductionEntryPage", () => {
  it("lists every product with a box beside it", async () => {
    await openPage();
    for (const name of ["Special", "Fish Sauce", "Sweet A"]) expect(box(name)).toBeTruthy();
  });

  it("saves each typed amount for the current shift and clears the boxes that saved", async () => {
    await openPage();
    fireEvent.change(box("Special"), { target: { value: "12.5" } });
    fireEvent.change(box("Sweet A"), { target: { value: "3" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.addRoleEntry).toHaveBeenCalledTimes(2));
    expect(api.addRoleEntry).toHaveBeenCalledWith({ location: "ONLINE", productId: 1, quantity: 12.5, date: "2026-11-28", shift: "NIGHT", batchId: expect.any(String) });
    expect(api.addRoleEntry).toHaveBeenCalledWith({ location: "ONLINE", productId: 3, quantity: 3, date: "2026-11-28", shift: "NIGHT", batchId: expect.any(String) });
    await waitFor(() => expect(box("Special").value).toBe(""));
  });

  it("sends a second batch of the same product and amount as a new batch, not a retry of the first", async () => {
    api.addRoleEntry.mockResolvedValue({});
    await openPage();
    fireEvent.change(box("Special"), { target: { value: "50" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(box("Special").value).toBe(""));
    fireEvent.change(box("Special"), { target: { value: "50" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.addRoleEntry).toHaveBeenCalledTimes(2));
    const [first, second] = api.addRoleEntry.mock.calls.map((c) => c[0].batchId);
    expect(first).not.toBe(second);
  });

  it("retries a failed batch as the same batch, so a save that did go through is not counted twice", async () => {
    api.addRoleEntry.mockRejectedValueOnce(new TypeError("Request timed out")).mockResolvedValue({});
    await openPage();
    fireEvent.change(box("Special"), { target: { value: "50" } });
    fireEvent.click(saveButton());
    await screen.findByText(/Request timed out/);
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.addRoleEntry).toHaveBeenCalledTimes(2));
    const [first, retry] = api.addRoleEntry.mock.calls.map((c) => c[0].batchId);
    expect(retry).toBe(first);
  });

  it("keeps an amount typed over the one being saved", async () => {
    let finish = () => {};
    api.addRoleEntry.mockReturnValueOnce(new Promise((r) => (finish = () => r({}))));
    await openPage();
    fireEvent.change(box("Special"), { target: { value: "50" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.addRoleEntry).toHaveBeenCalledTimes(1));
    fireEvent.change(box("Special"), { target: { value: "20" } });
    finish();
    await screen.findByText(/Added 1 product/);
    expect(box("Special").value).toBe("20");
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.addRoleEntry).toHaveBeenCalledTimes(2));
    const [first, second] = api.addRoleEntry.mock.calls.map((c) => c[0]);
    expect(second.quantity).toBe(20);
    expect(second.batchId).not.toBe(first.batchId);
  });

  it("keeps unsaved amounts when the page is left, and still retries an unconfirmed one as the same batch", async () => {
    api.addRoleEntry.mockRejectedValueOnce(new TypeError("Request timed out"));
    const { unmount } = await openPage();
    fireEvent.change(box("Special"), { target: { value: "50" } });
    fireEvent.click(saveButton());
    await screen.findByText(/Request timed out/);
    unmount();

    await openPage();
    expect(box("Special").value).toBe("50");
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.addRoleEntry).toHaveBeenCalledTimes(2));
    const [first, retry] = api.addRoleEntry.mock.calls.map((c) => c[0].batchId);
    expect(retry).toBe(first);
  });

  it("does not show one person's unsaved amounts to another", async () => {
    const { unmount } = await openPage();
    fireEvent.change(box("Special"), { target: { value: "50" } });
    unmount();
    auth.id = 6;
    await openPage();
    expect(box("Special").value).toBe("");
  });

  it("says a closed month is closed before anyone types", async () => {
    api.getRoleEntryStatus.mockResolvedValue({ ...open, closedReason: "2026-11 is a closed month. Ask an admin to reopen it, or request a correction instead." });
    await openPage();
    await screen.findByText(/closed month/);
    expect(box("Special").readOnly).toBe(true);
  });

  it("keeps a box filled when the server refuses it", async () => {
    api.addRoleEntry.mockRejectedValue(new Error("finished and locked"));
    await openPage();
    fireEvent.change(box("Special"), { target: { value: "4" } });
    fireEvent.click(saveButton());
    await screen.findByText(/finished and locked/);
    expect(box("Special").value).toBe("4");
  });

  it("shows what was already added this shift", async () => {
    api.listMyRoleEntries.mockResolvedValue([
      { id: 1, role: "PRODUCTION", location: "ONLINE", product: { id: 2, name: "Fish Sauce", sku: "AFP002", unit: "bottle" }, quantity: "7.00", entryDate: "2026-11-28", shift: "NIGHT", createdAt: "2026-11-28T10:00:00Z" },
    ]);
    await openPage();
    const row = () => screen.getAllByText("Fish Sauce").map((el) => el.closest("tr")).find(Boolean)!;
    await waitFor(() => expect(row().textContent).toContain("7"));
  });

  it("lists each batch saved this shift, newest first, with the latest in the summary", async () => {
    api.listMyRoleEntries.mockResolvedValue([
      { id: 2, role: "PRODUCTION", location: "OFFLINE", product: { id: 1, name: "Special", sku: "AFP001", unit: "bottle" }, quantity: "20.00", entryDate: "2026-11-28", shift: "NIGHT", createdAt: "2026-11-28T12:30:00Z" },
      { id: 1, role: "PRODUCTION", location: "ONLINE", product: { id: 2, name: "Fish Sauce", sku: "AFP002", unit: "bottle" }, quantity: "7.00", entryDate: "2026-11-28", shift: "NIGHT", createdAt: "2026-11-28T10:00:00Z" },
    ]);
    await openPage();
    expect(await screen.findByText("Saved this shift: 2 batches")).toBeTruthy();
    const items = screen.getByRole("list", { name: /Batches saved this shift/ }).querySelectorAll("li");
    expect([...items].map((li) => li.textContent)).toEqual([expect.stringMatching(/Special.*20.*Offline/), expect.stringMatching(/Fish Sauce.*7.*Online/)]);
    expect(screen.getByText(/^Last:/).textContent).toMatch(/Special · 20 bottle · Offline/);
  });

  it("says why it is closed and makes the boxes read-only when the shift is locked", async () => {
    api.getRoleEntryStatus.mockResolvedValue({ ...open, ONLINE: { locked: true, blockedBy: null } });
    await openPage();
    await screen.findByText(/finished and locked/);
    expect(box("Special").readOnly).toBe(true);
  });

  it("ignores characters that are not part of a quantity", async () => {
    await openPage();
    fireEvent.change(box("Special"), { target: { value: "1.234" } });
    expect(box("Special").value).toBe("");
    fireEvent.change(box("Special"), { target: { value: "abc" } });
    expect(box("Special").value).toBe("");
  });
});
