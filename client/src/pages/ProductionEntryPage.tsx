import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listProducts } from "../api/products";
import {
  addRoleEntry,
  getRoleEntryStatus,
  listMyRoleEntries,
  type RoleEntry,
  type RoleEntryLocation,
  type RoleEntryStatus,
} from "../api/roleEntries";
import type { Product } from "../types";
import { useOptionalAuth } from "../context/AuthContext";
import { useRealtimeVersion } from "../context/RealtimeContext";
import { PageHeader } from "../components/PageHeader";
import { BarButton, PageToolbar } from "../components/PageToolbar";
import { FilterSlot } from "../components/FilterSlot";
import { CategoryFilter } from "../components/CategoryFilter";
import { Dropdown } from "../components/Dropdown";
import { RowGlowScroll } from "../components/RowGlowScroll";
import { TableSkeleton } from "../components/Skeleton";
import { Toast } from "../components/Toast";
import { Button } from "../components/ui";
import { CheckIcon, ChevronIcon, CollapseAllIcon, ExpandAllIcon } from "../components/icons";
import { useCategoryReveal } from "../hooks/useCategoryReveal";
import { useBusyAction } from "../hooks/useBusyAction";
import { QTY_PATTERN, parseQty } from "../utils/auditorDraft";
import { formatDateDisplay, formatDateLong } from "../utils/dateFormat";
import { loadProductionDraft, productionDraftKey, saveProductionDraft } from "../utils/productionDraft";
import { getCurrentShiftAndDate, isWholeDayMode, SHIFT_LABELS, SHIFT_SHORT_LABELS } from "../utils/shift";
import { colors } from "../theme";
import "../styles/auditor-count.css";

const LOCATION_LABEL: Record<RoleEntryLocation, string> = { ONLINE: "Online", OFFLINE: "Offline" };
/// Same height the other tables use: where a category bar's sticky offset starts.
const HEADER_ROW_HEIGHT = 26;
const keyOf = (location: RoleEntryLocation, productId: number) => `${location}:${productId}`;

/// A new id for one batch (see api/roleEntries.ts addRoleEntry). randomUUID only exists in secure
/// contexts, and the app is also served over plain http on the LAN.
function newBatchId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/// What a locked side says, so nobody types into a sheet that will refuse them.
function lockedReason(status: RoleEntryStatus | null, location: RoleEntryLocation): string | null {
  if (status?.closedReason) return status.closedReason;
  const side = status?.[location];
  if (!side) return null;
  if (side.locked) return `${LOCATION_LABEL[location]} entries for this shift are finished and locked. Ask an admin to unlock them.`;
  if (side.blockedBy) {
    return `An earlier day (${formatDateDisplay(side.blockedBy.entryDate)}, ${SHIFT_LABELS[side.blockedBy.shift]}) is not finished yet, so ${LOCATION_LABEL[location]} entries are closed.`;
  }
  return null;
}

interface RowProps {
  product: Product;
  qty: string;
  /// Already added this shift from this page (all of this person's entries).
  added: number;
  collapsed: boolean;
  revealClass: string;
  readOnly: boolean;
  onQty: (productId: number, qty: string) => void;
  onEnter: (input: HTMLInputElement) => void;
}

/// One product row. Memoised, and every prop is stable between keystrokes except the row's own
/// `qty`, so typing in one box re-renders that row alone.
const ProductionRow = memo(function ProductionRow({ product, qty, added, collapsed, revealClass, readOnly, onQty, onEnter }: RowProps) {
  const value = parseQty(qty);
  const invalid = qty !== "" && value === null;
  return (
    <tr className={(collapsed ? "ae-cat-row ae-row-collapsed" : "ae-cat-row") + revealClass}>
      <td className="ae-cell-sku">{product.sku ?? "—"}</td>
      <td className="ae-cell-name ae-ac-name">
        {product.name}
        <span className="ae-ac-sub">{product.unit}</span>
      </td>
      <td style={{ textAlign: "right", color: added > 0 ? colors.ink : colors.subtleInk }}>{added > 0 ? added : "–"}</td>
      <td>
        <div className="ae-ac-count">
          <input
            className={`ae-input ae-input-cell ae-ac-input${value !== null && value > 0 ? " ae-input-cell--edited" : ""}${invalid ? " ae-input-cell--invalid" : ""}`}
            type="text"
            inputMode="decimal"
            enterKeyHint="next"
            autoComplete="off"
            placeholder="–"
            aria-label={`Produced: ${product.name}`}
            aria-invalid={invalid || undefined}
            value={qty}
            readOnly={readOnly}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => {
              const v = e.target.value.replace(",", ".");
              if (QTY_PATTERN.test(v)) onQty(product.id, v);
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              onEnter(e.currentTarget);
            }}
          />
        </div>
      </td>
    </tr>
  );
});

/// The Production account's sheet: the product list with a box per product for what was produced
/// this shift, like the auditor's count sheet. Typing fills boxes; Save sends every filled box as
/// an amount added to Production (In) for the current shift. It shows what this person has already
/// added, never the grid's stock figures. Each amount is saved through the server's normal entry
/// path, so a finished or out-of-order period refuses it.
export function ProductionEntryPage() {
  const realtime = useRealtimeVersion();
  // Read once per visit: a sheet left open across the shift change is refused by the server
  // instead of silently switching under someone mid-entry.
  const [{ date, shift }] = useState(() => getCurrentShiftAndDate());
  const [products, setProducts] = useState<Product[] | null>(null);
  const [status, setStatus] = useState<RoleEntryStatus | null>(null);
  const [entries, setEntries] = useState<RoleEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [location, setLocation] = useState<RoleEntryLocation>("ONLINE");
  const [category, setCategory] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const userId = useOptionalAuth()?.user?.id;
  const storageKey = userId === undefined ? null : productionDraftKey(userId, date, shift);
  const [kept] = useState(() => loadProductionDraft(storageKey));
  const [draft, setDraft] = useState<Record<string, string>>(kept.draft);
  const reveal = useCategoryReveal();
  const saving = useBusyAction();
  const tableRef = useRef<HTMLTableElement>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  /// The batch id of each box's unconfirmed save. Kept when a save fails (a timeout may still have
  /// gone through, so trying again must be the same batch), dropped once it is saved - the next
  /// amount typed in that box is a new batch.
  const batchIds = useRef<Record<string, string>>(kept.batchIds);
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
    saveProductionDraft(storageKey, { draft, batchIds: batchIds.current });
  }, [storageKey, draft]);

  useEffect(() => {
    let cancelled = false;
    listProducts()
      .then((list) => !cancelled && setProducts(list.filter((p) => p.isActive)))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : "Could not load the product list"));
    return () => {
      cancelled = true;
    };
  }, [refreshTick]);

  const refresh = useCallback(async () => {
    try {
      const [s, e] = await Promise.all([getRoleEntryStatus(date, shift), listMyRoleEntries(date, shift)]);
      setStatus(s);
      setEntries(e);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load this shift");
    }
  }, [date, shift]);

  // Also reloads when another screen changes something (a finished day unlocks the sheet).
  useEffect(() => {
    void refresh();
  }, [refresh, realtime]);

  const blocked = lockedReason(status, location);
  const readOnly = blocked !== null;

  // What this person has already added this shift, per place and product.
  const addedBy = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of entries) m.set(keyOf(e.location, e.product.id), (m.get(keyOf(e.location, e.product.id)) ?? 0) + Number(e.quantity));
    // Amounts have at most 2 decimals; round the sum so 0.1 + 0.2 shows 0.3, not 0.30000000000000004.
    for (const [k, v] of m) m.set(k, Math.round(v * 100) / 100);
    return m;
  }, [entries]);

  const locationRef = useRef(location);
  useEffect(() => {
    locationRef.current = location;
  });
  const setQty = useCallback((productId: number, qty: string) => setDraft((d) => ({ ...d, [keyOf(locationRef.current, productId)]: qty })), []);
  const onEnter = useCallback((input: HTMLInputElement) => {
    const inputs = [...(tableRef.current?.querySelectorAll<HTMLInputElement>("tr:not(.ae-row-collapsed) input.ae-ac-input") ?? [])];
    inputs[inputs.indexOf(input) + 1]?.focus();
  }, []);

  const categories = useMemo(() => [...new Set((products ?? []).map((p) => p.category))], [products]);
  const filled = (loc: RoleEntryLocation, id: number) => {
    const v = parseQty(draft[keyOf(loc, id)] ?? "");
    return v !== null && v > 0;
  };
  const filledAll = (products ?? []).flatMap((p) =>
    (["ONLINE", "OFFLINE"] as const).filter((loc) => filled(loc, p.id)).map((loc) => ({ product: p, location: loc, typed: draft[keyOf(loc, p.id)], qty: Number(draft[keyOf(loc, p.id)]) })),
  );
  const filledHere = filledAll.filter((f) => f.location === location).length;

  const groups = useMemo(() => {
    const map = new Map<string, Product[]>();
    for (const p of products ?? []) {
      if (category && p.category !== category) continue;
      const list = map.get(p.category);
      if (list) list.push(p);
      else map.set(p.category, [p]);
    }
    return [...map.entries()];
  }, [products, category]);
  const allExpanded = groups.length > 0 && groups.every(([c]) => expanded[c]);
  const perCategory = useMemo(() => {
    const out = new Map<string, number>();
    for (const p of products ?? []) if (filled(location, p.id)) out.set(p.category, (out.get(p.category) ?? 0) + 1);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, draft, location]);

  /// Sends every filled box of the place on screen, one amount each. A box that saved is cleared;
  /// one the server refused stays filled, so nothing typed is lost.
  async function handleSave() {
    const batch = filledAll.filter((f) => f.location === location);
    let saved = 0;
    const failed: string[] = [];
    await saving.run(async () => {
      for (const f of batch) {
        const k = keyOf(f.location, f.product.id);
        const batchId = (batchIds.current[k] ??= newBatchId());
        // Written down before it is sent, so a reload mid-save still retries the same batch.
        saveProductionDraft(storageKey, { draft: draftRef.current, batchIds: batchIds.current });
        try {
          await addRoleEntry({ location: f.location, productId: f.product.id, quantity: f.qty, date, shift, batchId });
          delete batchIds.current[k];
          saved += 1;
          setDraft((d) => {
            // Typed over while this was saving: the new amount is a batch of its own.
            if (d[k] !== f.typed) return d;
            const next = { ...d };
            delete next[k];
            return next;
          });
        } catch (e) {
          failed.push(`${f.product.name}: ${e instanceof Error ? e.message : "not saved"}`);
        }
      }
    });
    await refresh();
    if (saved > 0) setDone(`Added ${saved} ${saved === 1 ? "product" : "products"} to ${LOCATION_LABEL[location]} Production (In).`);
    if (failed.length > 0) setError(failed.slice(0, 3).join(" · ") + (failed.length > 3 ? ` · and ${failed.length - 3} more` : ""));
  }

  const wholeDay = isWholeDayMode();
  const total = products?.length ?? 0;

  return (
    <div className="ae-ac-page">
      <PageHeader
        title={`Production - ${formatDateLong(date)}${wholeDay ? "" : ` - ${SHIFT_SHORT_LABELS[shift]}`}`}
        badges={
          <Button
            type="button"
            size="sm"
            className="ae-ac-submit"
            aria-disabled={readOnly || filledHere === 0 || undefined}
            loading={saving.busy}
            loadingLabel="Saving…"
            title={readOnly ? "This shift can't take entries right now" : filledHere === 0 ? "Type an amount for at least one product first" : `Add these to ${LOCATION_LABEL[location]} Production (In)`}
            onClick={() => !readOnly && filledHere > 0 && void handleSave()}
          >
            <CheckIcon />
            {filledHere > 0 ? `Save (${filledHere})` : "Save"}
          </Button>
        }
      >
        <PageToolbar
          label="Production"
          activeFilters={category !== "" ? 1 : 0}
          onClearFilters={() => setCategory("")}
          filters={
            <>
              <Dropdown
                aria-label="Where it was produced"
                value={location}
                onChange={(v) => setLocation(v as RoleEntryLocation)}
                options={[
                  { value: "ONLINE", label: "Online" },
                  { value: "OFFLINE", label: "Offline" },
                ]}
              />
              <FilterSlot active={category !== ""} label="Category">
                <CategoryFilter categories={categories} value={category} onChange={setCategory} />
              </FilterSlot>
            </>
          }
          actions={
            <BarButton
              label={allExpanded ? "Collapse all categories" : "Expand all categories"}
              icon={allExpanded ? <CollapseAllIcon /> : <ExpandAllIcon />}
              title={allExpanded ? "Close every category" : "Open every category"}
              disabledReason={!products ? "The product list is still loading" : groups.length === 0 ? "No categories to show" : undefined}
              onClick={() => setExpanded(Object.fromEntries(categories.map((c) => [c, !allExpanded])))}
            />
          }
        />
      </PageHeader>

      <Toast message={error} onDismiss={() => setError(null)} variant="error" duration={null} />
      <Toast message={done} onDismiss={() => setDone(null)} variant="success" />

      {blocked && (
        <p className="ae-ac-banner ae-ac-banner--attention" role="status">
          {blocked}
        </p>
      )}
      {!blocked && (
        <p className="ae-ac-banner" role="status">
          Type what was produced and Save. Amounts are added to {status?.column ?? "Production (In)"} for this shift; "Added" is what you have already entered.
        </p>
      )}

      {entries.length > 0 && (
        <details className="ae-prod-log">
          <summary>
            <span className="ae-prod-log-title">
              Saved this shift: {entries.length} {entries.length === 1 ? "batch" : "batches"}
            </span>
            <span className="ae-prod-log-last">
              Last: {timeOf(entries[0].createdAt)} · {entries[0].product.name} · {Number(entries[0].quantity)} {entries[0].product.unit} ·{" "}
              {LOCATION_LABEL[entries[0].location]}
            </span>
          </summary>
          <ol className="ae-prod-log-list" aria-label="Batches saved this shift, newest first">
            {entries.map((e) => (
              <li key={e.id}>
                <time dateTime={e.createdAt}>{timeOf(e.createdAt)}</time>
                <span className="ae-prod-log-name">{e.product.name}</span>
                <span className="ae-prod-log-qty">
                  {Number(e.quantity)} <small>{e.product.unit}</small>
                </span>
                <span className={`ae-prod-log-loc ae-prod-log-loc--${e.location.toLowerCase()}`}>{LOCATION_LABEL[e.location]}</span>
              </li>
            ))}
          </ol>
        </details>
      )}

      {!products ? (
        error ? (
          <div style={{ display: "grid", justifyItems: "start", gap: 10, padding: "8px 2px" }}>
            <span style={{ color: colors.subtleInk, fontSize: "calc(13px * var(--ae-fs, 1))" }}>The product list could not be loaded.</span>
            <Button onClick={() => setRefreshTick((t) => t + 1)}>Try again</Button>
          </div>
        ) : (
          <TableSkeleton headers={["SKU", "Product", "Added", "Produced"]} minWidth={320} label="Loading products…" />
        )
      ) : (
        <div className="ae-grid-fill">
          <RowGlowScroll focusStorageKey={`ala-eh-focus:production:${date}:${shift}`}>
            <table ref={tableRef} className="ae-table ae-table--center-head ae-table--compact ae-table--fit ae-ac-table">
              <thead>
                <tr>
                  <th className="ae-col-id">SKU</th>
                  <th className="ae-col-id">Product</th>
                  <th>Added</th>
                  <th>{LOCATION_LABEL[location]} Produced</th>
                </tr>
              </thead>
              <tbody>
                {groups.map(([cat, rows]) => {
                  const isCollapsed = !expanded[cat];
                  const n = perCategory.get(cat) ?? 0;
                  return (
                    <Fragment key={cat}>
                      <tr>
                        <td colSpan={4} style={{ padding: 0, position: "sticky", top: HEADER_ROW_HEIGHT, zIndex: 2 }}>
                          <button
                            type="button"
                            className={`ae-cat-toggle${n > 0 ? " ae-cat-toggle--edited" : ""}`}
                            aria-expanded={!isCollapsed}
                            title={`${isCollapsed ? "Expand" : "Collapse"} ${cat}${n > 0 ? ` (${n} typed)` : ""}`}
                            onClick={() => reveal.toggle(cat, !isCollapsed, true, () => setExpanded((e) => ({ ...e, [cat]: isCollapsed })))}
                          >
                            <span className="ae-cat-label">
                              <span
                                style={{
                                  display: "inline-flex",
                                  transform: isCollapsed || reveal.closing(cat) ? "rotate(-90deg)" : "none",
                                  transition: "transform 160ms cubic-bezier(0.22, 1, 0.36, 1)",
                                }}
                              >
                                <ChevronIcon />
                              </span>
                              {cat}
                            </span>
                            <span className="ae-ac-cat-count" aria-label={`${n} of ${rows.length} typed`}>
                              {n}/{rows.length}
                            </span>
                          </button>
                        </td>
                      </tr>
                      {rows.map((p) => (
                        <ProductionRow
                          key={p.id}
                          product={p}
                          qty={draft[keyOf(location, p.id)] ?? ""}
                          added={addedBy.get(keyOf(location, p.id)) ?? 0}
                          collapsed={isCollapsed}
                          revealClass={reveal.rowClass(cat)}
                          readOnly={readOnly}
                          onQty={setQty}
                          onEnter={onEnter}
                        />
                      ))}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            {groups.length === 0 && (
              <p style={{ margin: 0, padding: "24px 12px", textAlign: "center", color: colors.subtleInk, fontSize: "calc(13px * var(--ae-fs, 1))" }}>
                {total === 0 ? "No products yet." : "Nothing matches these filters."}
              </p>
            )}
          </RowGlowScroll>
        </div>
      )}
    </div>
  );
}
