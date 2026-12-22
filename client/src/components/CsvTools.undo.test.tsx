import { useEffect, useState } from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TopProgressProvider } from "../hooks/useTopProgress";
import type { Product } from "../types";
import { draftAction } from "../utils/manualCountDrafts";
import { CsvTools, type CsvColumn } from "./CsvTools";

const columns: CsvColumn[] = [{ key: "manualCount", label: "Manual Count", editable: true }];
const product = (id: number, name: string): Product => ({
  id,
  sku: null,
  name,
  category: "Class A (Liter)",
  unit: "Liter",
  isActive: true,
  sortOrder: id,
  lowStockThreshold: null,
});
// As the Manual Count page hands them over: a product nobody counted yet is "".
const SAVED: Record<number, number | null> = { 1: null, 2: 8, 3: null };
const rows = [product(1, "Sweet A"), product(2, "Special A"), product(3, "Premium A")].map((p) => ({ product: p, entry: { manualCount: SAVED[p.id] ?? "" } }));

/// Holds staged counts the way the page does: strings, "" for a cell with nothing in it.
let drafts: Record<number, string> = {};
function Page({ typed = {} }: { typed?: Record<number, string> }) {
  const [state, setState] = useState(typed);
  useEffect(() => {
    drafts = state;
  }, [state]);
  return (
    <TopProgressProvider>
      <CsvTools
        filenamePrefix="manual-count"
        date="2026-10-14"
        rows={rows}
        columns={columns}
        onImportRow={async (id, values) => setState((d) => ({ ...d, [id]: String(values.manualCount) }))}
        getPendingValue={(id) => (state[id] === undefined || state[id] === "" ? undefined : Number(state[id]))}
        canImport
        importKeys={["manualCount"]}
        blankAsZero
        showExport={false}
        showPdf={false}
      />
    </TopProgressProvider>
  );
}

async function importFile(csv: string) {
  fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File([csv], "counts.csv", { type: "text/csv" })] } });
  await screen.findByText("Review Import");
}

describe("CsvTools - Undo Import", () => {
  it("empties a cell nobody had counted, instead of recording a count of 0", async () => {
    render(<Page typed={{ 3: "4" }} />);
    await importFile("PRODUCTS,Manual Count\nSweet A,5\nSpecial A,9\nPremium A,6\n");
    fireEvent.click(screen.getByRole("button", { name: "Save (3)" }));
    await waitFor(() => expect(drafts).toEqual({ 1: "5", 2: "9", 3: "6" }));

    fireEvent.click(await screen.findByRole("button", { name: "Undo Import" }));
    // Not counted, the saved 8, and the 4 typed before the import.
    await waitFor(() => expect(drafts).toEqual({ 1: "", 2: "8", 3: "4" }));
    expect(draftAction(drafts[1], SAVED[1])).toEqual({ kind: "none" });
    expect(draftAction(drafts[2], SAVED[2])).toEqual({ kind: "none" });
  });
});

describe("CsvTools - figures as Excel writes them", () => {
  it("reads a thousands separator, and names the cells it could not read", async () => {
    render(<Page />);
    await importFile('PRODUCTS,Manual Count\nSweet A,"1,234"\nSpecial A,12 pcs\nPremium A,-3\n');
    const note = screen.getByRole("alert");
    expect(note.textContent).toContain("Not read, left unchanged (2)");
    expect(note.textContent).toContain('Special A (Manual Count: "12 pcs")');
    expect(note.textContent).toContain('Premium A (Manual Count: "-3")');
    fireEvent.click(screen.getByRole("button", { name: "Save (1)" }));
    await waitFor(() => expect(drafts).toEqual({ 1: "1234" }));
  });
});
