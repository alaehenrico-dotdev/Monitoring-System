import { describe, expect, it } from "vitest";
import type { PeriodMonitoring } from "../api/periodMonitoring";
import { safeCell } from "./csv";
import { toExcelTable } from "./excel";
import { periodCsv } from "./periodMonitoring";

describe("text a spreadsheet would run as a formula", () => {
  it("is defused, and plain figures are left alone", () => {
    for (const bad of ["=1+1", "+cmd|x", "-2+3", "@SUM(A1)", " =1+1", "\t=1+1"]) expect(safeCell(bad), bad).toBe(`'${bad}`);
    for (const fine of ["Sweet A", "", "-", "-5", "+5", "-1,234.50", "-12%", "a=b"]) expect(safeCell(fine), fine).toBe(fine);
  });

  it("is defused in the Excel table, whose numbers stay numbers", () => {
    const html = toExcelTable(["Product", "Variance"], [['=HYPERLINK("x")', "-5"], ["Sweet A", -7]]);
    expect(html).toContain("<td>'=HYPERLINK");
    expect(html).toContain("<td>-5</td>");
    expect(html).toContain("<td>-7</td>");
  });

  it("is defused in the Weekly / Monthly Monitoring CSV", () => {
    const figures = { onlineOut: 1, offlineOut: 0, totalOut: 1, backloads: 0, rts: 0, productionIn: 0, netVariance: -2, absVariance: 2 };
    const data = { products: [{ category: "@Oils", sku: null, name: "=1+1", unit: "Liter", ...figures }], totals: figures } as unknown as PeriodMonitoring;
    expect(periodCsv(data).split("\r\n")[1]).toBe("'@Oils,,'=1+1,Liter,1,0,1,0,0,0,-2,2");
  });
});
