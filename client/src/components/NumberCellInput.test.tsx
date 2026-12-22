import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Product } from "../types";
import { StockGrid, type GridRow } from "./StockGrid";

const columns = [{ key: "stockIn", label: "Stocks In", editable: true }];
const row = (id: number, category: string): GridRow => ({
  product: { id, sku: null, name: `Product ${id}`, category } as Product,
  entry: { stockIn: 0 },
});

function grid(rows: GridRow[]) {
  const onCommit = vi.fn();
  const { container } = render(<StockGrid rows={rows} columns={columns} onCommit={onCommit} />);
  const cell = (id: number) => container.querySelector<HTMLInputElement>(`[data-cell="${id}:stockIn"]`)!;
  return { onCommit, cell };
}

describe("a grid cell's arrows", () => {
  it("commit a step made without clicking into the cell first", () => {
    const { onCommit, cell } = grid([row(1, "Oils"), row(2, "Oils")]);
    fireEvent.click(screen.getAllByLabelText("Increase")[0]);
    expect(document.activeElement).toBe(cell(1));
    expect(cell(1).value).toBe("1");
    cell(2).focus();
    expect(onCommit).toHaveBeenCalledWith(1, "stockIn", 1);
  });

  it("never step below 0, and leave a formula being typed alone", () => {
    const { cell } = grid([row(1, "Oils")]);
    fireEvent.click(screen.getByLabelText("Decrease"));
    expect(cell(1).value).toBe("0");
    fireEvent.change(cell(1), { target: { value: "4+2" } });
    fireEvent.click(screen.getByLabelText("Increase"));
    expect(cell(1).value).toBe("4+2");
  });
});

describe("keyboard navigation past a collapsed category", () => {
  it("goes to the next row on screen instead of a hidden one", () => {
    const { cell } = grid([row(1, "Oils"), row(2, "Spices"), row(3, "Vinegars")]);
    // Every category starts closed; open the first and the last.
    fireEvent.click(screen.getByRole("button", { name: /^Oils/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Vinegars/ }));
    cell(1).focus();
    fireEvent.keyDown(cell(1), { key: "ArrowDown" });
    expect(document.activeElement).toBe(cell(3));
    fireEvent.keyDown(cell(3), { key: "ArrowUp" });
    expect(document.activeElement).toBe(cell(1));
  });
});
