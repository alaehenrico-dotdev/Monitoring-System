import { useEffect, useMemo, useState } from "react";
import { getTotalStocks } from "../api/totalStocks";
import type { TotalStockRow } from "../types";
import { PageHeader } from "../components/PageHeader";
import { PageToolbar } from "../components/PageToolbar";
import { FilterSlot } from "../components/FilterSlot";
import { SearchInput } from "../components/SearchInput";
import { CategoryFilter } from "../components/CategoryFilter";
import { DateStepper } from "../components/DateStepper";
import { Toast } from "../components/Toast";
import { TableSkeleton } from "../components/Skeleton";
import { TextInput } from "../components/ui";
import { SyncIcon } from "../components/icons";
import { matchesSearch } from "../utils/search";
import { formatDateLong } from "../utils/dateFormat";
import { getCurrentShiftAndDate } from "../utils/shift";
import { useResetOnKeyChange } from "../hooks/useResetOnKeyChange";
import { useAuth } from "../context/AuthContext";
import { useRealtimeVersion } from "../context/RealtimeContext";

const STORAGE_KEY = "ae-critical-stock-threshold";
const DEFAULT_THRESHOLD = 80;

function loadThreshold(): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved !== null && Number.isFinite(Number(saved)) && Number(saved) >= 0) return saved;
  } catch {
    // Private window / blocked storage - the default is fine.
  }
  return String(DEFAULT_THRESHOLD);
}

const fmt = (n: number) => n.toLocaleString("en-US");

function StockTable({ rows, empty, showStatus, totalOnly }: { rows: TotalStockRow[]; empty: string; showStatus?: boolean; totalOnly?: boolean }) {
  const span = 4 + (totalOnly ? 0 : 2) + (showStatus ? 1 : 0);
  return (
    <div className="ae-table-scroll table-scroll" style={{ margin: 0 }}>
      <table className="ae-table ae-table--center-head ae-table--compact">
        <thead>
          <tr>
            <th>SKU</th>
            <th>Product</th>
            <th>Category</th>
            {!totalOnly && <th>Online</th>}
            {!totalOnly && <th>Offline</th>}
            <th>Consolidated</th>
            {showStatus && <th>Status</th>}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={span} style={{ padding: 14, opacity: 0.7 }}>
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((r) => (
              <tr key={r.product.id}>
                <td className="ae-cell-sku">{r.product.sku ?? "—"}</td>
                <td className="ae-cell-name">{r.product.name}</td>
                <td>{r.product.category}</td>
                {!totalOnly && <td>{fmt(r.onlineRemainingStock)}</td>}
                {!totalOnly && <td>{fmt(r.offlineRemainingStock)}</td>}
                <td style={{ fontWeight: 700 }}>{fmt(r.totalRemainingStock)}</td>
                {showStatus && (
                  <td style={{ fontWeight: 600, color: r.totalRemainingStock < 0 ? "var(--ae-danger-text, #c1272d)" : undefined }}>
                    {r.totalRemainingStock < 0 ? "Negative" : "No stock"}
                  </td>
                )}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

/// Products running out, from the same Consolidated figures: the ones still in
/// stock but under a limit you set, and, below them, the ones with none left
/// (zero) or below zero.
export function CriticalStocksPage() {
  const { user } = useAuth();
  // Production sees the combined figure only, not the online / offline split.
  const totalOnly = user?.role === "PRODUCTION";
  const view = "both" as "both" | "critical" | "out";
  const showCritical = view !== "out";
  const showOut = view !== "critical";
  const [date, setDate] = useState(getCurrentShiftAndDate().date);
  const [rows, setRows] = useState<TotalStockRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [thresholdText, setThresholdText] = useState(loadThreshold);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);
  const realtimeVersion = useRealtimeVersion();

  useResetOnKeyChange(date, () => {
    setRows(null);
    setError(null);
  });
  useEffect(() => {
    // Ignore a reply that lands after the date changed, or a slow one for the old
    // date would show its figures under the new date's heading.
    let cancelled = false;
    getTotalStocks(date)
      .then((data) => {
        if (!cancelled) setRows(data);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load stocks");
      });
    return () => {
      cancelled = true;
    };
  }, [date, realtimeVersion, refreshTick]);

  const parsed = Number(thresholdText);
  const threshold = thresholdText.trim() !== "" && Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  useEffect(() => {
    if (threshold === null) return;
    try {
      localStorage.setItem(STORAGE_KEY, String(threshold));
    } catch {
      // Best effort only.
    }
  }, [threshold]);

  const categories = useMemo(() => Array.from(new Set((rows ?? []).map((r) => r.product.category))).sort(), [rows]);

  const { critical, out } = useMemo(() => {
    const visible = (rows ?? []).filter(
      (r) => matchesSearch([r.product.sku, r.product.name, r.product.category], query) && (category === "" || r.product.category === category),
    );
    const byName = (a: TotalStockRow, b: TotalStockRow) => a.product.name.localeCompare(b.product.name);
    return {
      // Still in stock, but under the limit; lowest first.
      critical:
        threshold === null
          ? []
          : visible
              .filter((r) => r.totalRemainingStock > 0 && r.totalRemainingStock < threshold)
              .sort((a, b) => a.totalRemainingStock - b.totalRemainingStock || byName(a, b)),
      // Nothing left, or below zero; the most negative first.
      out: visible.filter((r) => r.totalRemainingStock <= 0).sort((a, b) => a.totalRemainingStock - b.totalRemainingStock || byName(a, b)),
    };
  }, [rows, query, category, threshold]);

  const negativeCount = out.filter((r) => r.totalRemainingStock < 0).length;
  const zeroCount = out.length - negativeCount;
  const heading: React.CSSProperties = { margin: "18px 0 8px", display: "flex", alignItems: "baseline", gap: 10 };
  const count: React.CSSProperties = { fontSize: 12, opacity: 0.7, fontWeight: 500 };

  return (
    <div>
      <PageHeader
        title={`${view === "out" ? "Out of Stocks" : "Critical Stocks"} - ${formatDateLong(date)}`}
        subtitle={view === "out" ? "Products with no stock left, or below zero (online + offline combined)." : view === "critical" ? "Products running low (online + offline combined)." : "Products running low, out of stock, or below zero (online + offline combined)."}
      >
        <PageToolbar
          label={view === "out" ? "Out of Stocks" : "Critical Stocks"}
          activeFilters={(query.trim() !== "" ? 1 : 0) + (category !== "" ? 1 : 0)}
          onClearFilters={() => {
            setQuery("");
            setCategory("");
          }}
          menus={[
            {
              id: "view",
              label: "View",
              sections: [{ items: [{ id: "refresh", label: "Refresh", icon: <SyncIcon />, onSelect: () => setRefreshTick((t) => t + 1) }] }],
            },
          ]}
          filters={
            <>
              {showCritical && <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600 }}>
                Critical below
                <TextInput
                  type="number"
                  min="0"
                  step="any"
                  inputMode="decimal"
                  aria-label="Critical stock level"
                  aria-invalid={threshold === null || undefined}
                  value={thresholdText}
                  onChange={(e) => setThresholdText(e.target.value)}
                  style={{ width: 80 }}
                />
              </label>}
              <FilterSlot active={query.trim() !== ""} label="Search">
                <SearchInput value={query} onChange={setQuery} placeholder="Search SKU or category…" />
              </FilterSlot>
              <FilterSlot active={category !== ""} label="Category">
                <CategoryFilter categories={categories} value={category} onChange={setCategory} />
              </FilterSlot>
              <DateStepper value={date} onChange={setDate} todayValue={getCurrentShiftAndDate().date} />
            </>
          }
        />
      </PageHeader>
      <Toast message={error} onDismiss={() => setError(null)} variant="error" duration={null} />
      {!rows ? (
        <TableSkeleton headers={totalOnly ? ["SKU", "Product", "Category", "Consolidated"] : ["SKU", "Product", "Category", "Online", "Offline", "Consolidated"]} minWidth={640} label="Loading stocks…" />
      ) : (
        <div style={{ padding: "0 2px 24px" }}>
          {showCritical && (<>
          <h3 style={heading}>
            Critical stocks{threshold !== null && ` - below ${fmt(threshold)}`}
            <span style={count}>{critical.length} product{critical.length === 1 ? "" : "s"}</span>
          </h3>
          <StockTable
            totalOnly={totalOnly}
            rows={critical}
            empty={threshold === null ? "Enter a stock level (0 or more) to list the products below it." : `No products are below ${fmt(threshold)}.`}
          />
          </>)}

          {showOut && (<>
          <h3 style={heading}>
            No stocks
            <span style={count}>
              {zeroCount} out of stock · {negativeCount} negative
            </span>
          </h3>
          <StockTable rows={out} totalOnly={totalOnly} showStatus empty="Nothing is out of stock or negative." />
          </>)}
        </div>
      )}
    </div>
  );
}
