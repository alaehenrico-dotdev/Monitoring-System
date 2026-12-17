import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import {
  exportChangeLogCsv,
  listChangeLogPage,
  listChangeLogUsers,
  type ChangeLogFilters,
} from "../api/changeLog";
import { listProducts } from "../api/products";
import type { ChangeLogEntry, Product } from "../types";
import { PageToolbar } from "../components/PageToolbar";
import { FilterSlot } from "../components/FilterSlot";
import { DownloadIcon } from "../components/icons";
import { PageHeader } from "../components/PageHeader";
import { Toast } from "../components/Toast";
import { SearchInput } from "../components/SearchInput";
import { Dropdown } from "../components/Dropdown";
import { DateRangePicker } from "../components/DateRangePicker";
import { Pager } from "../components/Pager";
import { usePagedList } from "../hooks/usePagedList";
import { matchesSearch } from "../utils/search";
import {
  endOfDayIso,
  recordLabel,
  recordParts,
  startOfDayIso,
} from "../utils/changeLogLabel";
import { formatStamp, localDateStamp } from "../utils/dateFormat";
import { copyExportToDrive } from "../utils/driveCopy";
import { saveBlob } from "../utils/saveBlob";
import { TABLE_LABELS, ACTION_COLOR } from "../config/changeLog";
import { colors } from "../theme";
import { RowGlowScroll } from "../components/RowGlowScroll";
import { TableSkeleton } from "../components/Skeleton";
import { useResetOnKeyChange } from "../hooks/useResetOnKeyChange";
import { useRealtimeVersion } from "../context/RealtimeContext";
import { useReadOnlyPhone } from "../hooks/useReadOnlyPhone";
import { useSearchHandoff } from "../hooks/useSearchHandoff";

const SYSTEM_TABLE = "system";
/// Rows per category: with every table showing, each category is a short
/// preview; picking one table gives that category room.
const ROWS_ALL_TABLES = 20;
const ROWS_ONE_TABLE = 100;
const REFRESH_DEBOUNCE_MS = 400;
/// On a phone the product name goes last, so when the line is cut it is the name that loses
/// its tail, not the date or shift: "AFP067 · Nov 7 · Night · CHILI POWDER 1KG". The group
/// heading already says Online / Offline, so that part is dropped (RecordCell does this).
const DATE_COLOR = "var(--ae-success-text)";
const LOCATION_COLOR: Record<string, string> = {
  Online: "var(--ae-info-text, #3b8eea)",
  Offline: "var(--ae-warning-text)",
};

function RecordCell({ entry, phone }: { entry: ChangeLogEntry; phone: boolean }) {
  const p = recordParts(entry.context);
  if (!p) return <>{recordLabel(entry.context, entry.recordId)}</>;
  const date = p.date && <span style={{ color: DATE_COLOR }}>{p.date}</span>;
  if (phone) {
    // SKU, date, shift, then the name: see the note above.
    const items = [p.sku, date, p.shift, p.name].filter(Boolean);
    return (
      <>
        {items.map((item, i) => (
          <Fragment key={i}>
            {i > 0 && " · "}
            {item}
          </Fragment>
        ))}
      </>
    );
  }
  return (
    // Laid out by .ae-cl-rec (base.css): fixed tracks so the parts line up down the column,
    // folding date / shift / page under the name on a narrow window.
    <div className={p.date?.includes(",") ? "ae-cl-rec ae-cl-rec--year" : "ae-cl-rec"}>
      <span className="ae-cl-rec-sku">{p.sku}</span>
      <span className="ae-cl-rec-name">{p.name}</span>
      <div className="ae-cl-rec-meta">
        <span style={{ color: DATE_COLOR }}>{p.date}</span>
        <span>{p.shift}</span>
        <span style={{ fontWeight: 600, color: p.location ? LOCATION_COLOR[p.location] : undefined }}>{p.location}</span>
      </div>
    </div>
  );
}

const COLUMNS = ["When", "Record", "Action", "What changed", "Changed By", ""];

const SOURCE_TAG: Record<"import" | "reset", string> = {
  import: "CSV import",
  reset: "Data reset",
};

const EVENT_LABELS: Record<string, string> = {
  data_reset: "All data reset",
  login: "Signed in",
  login_failed: "Failed sign-in",
  backup_download: "Database backup downloaded",
  backup_restore: "Database restored from a backup",
  extra_column_label: "Added column renamed",
  product_sync: "Product list updated from a sheet",
};

function changeEventLabel(entry: ChangeLogEntry): string {
  const value = entry.newValue as { event?: string; username?: string } | null;
  const event = value?.event;
  const label = (event && EVENT_LABELS[event]) || event || "System event";
  // Who a sign-in was for - the row's own user is empty on a failed attempt.
  return event === "login" || event === "login_failed"
    ? `${label}${value?.username ? ` (${value.username})` : ""}`
    : label;
}
const REPORTS_TABLE = "reports";
const TABLE_FILTERS = ["", ...Object.keys(TABLE_LABELS), SYSTEM_TABLE];
const tableLabel = (table: string) =>
  table === SYSTEM_TABLE ? "System" : (TABLE_LABELS[table] ?? table);

/**
 * Section 4.8 - Change Log (grouped by table): every create/edit to a stock entry, manual
 * count, product, or receipt is timestamped and attributed to the encoder
 * who made it, so a disputed number can be traced back to its source
 * instead of disappearing into an overwritten cell (Section 2.1). The
 * backend has recorded this from day one (recordChange() in every write
 * path); this page is the first place it's actually visible.
 *
 * System-level events such as data resets are shown alongside record changes.
 */
export function ChangeLogPage() {
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tableFilter, setTableFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [userId, setUserId] = useState("");
  const [action, setAction] = useState("");
  const [productId, setProductId] = useState("");
  const [shift, setShift] = useState("");
  const [importOnly, setImportOnly] = useState(false);
  const [reportType, setReportType] = useState("");
  const [reportSection, setReportSection] = useState("");
  const [users, setUsers] = useState<{ id: number; name: string }[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [query, setQuery] = useState("");
  // "Search the Change Log for ..." on the phone's search fills this box.
  useSearchHandoff("changelog-query", setQuery);
  const [expanded, setExpanded] = useState<number | null>(null);
  // Tables whose group is collapsed - every group starts open.
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const realtimeVersion = useRealtimeVersion();

  // Everything the server filters on. `query` is not part of it: search stays
  // a client-side narrowing of the rows already loaded.
  const filters = useMemo<ChangeLogFilters>(
    () => ({
      tableName: tableFilter || undefined,
      dateFrom: dateFrom ? startOfDayIso(dateFrom) : undefined,
      dateTo: dateTo ? endOfDayIso(dateTo) : undefined,
      userId: userId ? Number(userId) : undefined,
      action: (action || undefined) as ChangeLogFilters["action"],
      productId: productId ? Number(productId) : undefined,
      shift: (shift || undefined) as ChangeLogFilters["shift"],
      importOnly: importOnly || undefined,
      // Only meaningful (and only offered) while looking at generated reports.
      reportType:
        tableFilter === REPORTS_TABLE
          ? ((reportType || undefined) as ChangeLogFilters["reportType"])
          : undefined,
      reportSection:
        tableFilter === REPORTS_TABLE
          ? ((reportSection || undefined) as ChangeLogFilters["reportSection"])
          : undefined,
    }),
    [
      tableFilter,
      dateFrom,
      dateTo,
      userId,
      action,
      productId,
      shift,
      importOnly,
      reportType,
      reportSection,
    ],
  );
  const filterKey = JSON.stringify(filters);

  // Each category loads and pages on its own (see CategorySection), so the
  // page only has to know which categories exist and whether any has rows.
  const categories = useMemo(
    () => (tableFilter ? [tableFilter] : [...Object.keys(TABLE_LABELS), SYSTEM_TABLE]),
    [tableFilter],
  );
  const pageSize = tableFilter ? ROWS_ONE_TABLE : ROWS_ALL_TABLES;
  const [status, setStatus] = useState<Record<string, { loaded: boolean; count: number }>>({});
  useResetOnKeyChange(filterKey, () => setStatus({}));
  const reportStatus = useCallback(
    (table: string, loaded: boolean, count: number) =>
      setStatus((cur) =>
        cur[table]?.loaded === loaded && cur[table]?.count === count ? cur : { ...cur, [table]: { loaded, count } },
      ),
    [],
  );

  // The user/product pickers are a convenience - without them the filters
  // just aren't offered, the log itself still works.
  useEffect(() => {
    listChangeLogUsers()
      .then(setUsers)
      .catch(() => {});
    listProducts({ includeInactive: true })
      .then(setProducts)
      .catch(() => {});
  }, []);

  function exportCsv() {
    setExporting(true);
    exportChangeLogCsv(filters)
      .then((blob) => {
        // BOM so Excel reads the "→" in "What changed" as UTF-8.
        const file = new Blob(["﻿", blob], { type: "text/csv;charset=utf-8" });
        const name = `change-log-${localDateStamp()}.csv`;
        saveBlob(file, name);
        copyExportToDrive(name, file);
      })
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : "Export failed");
      })
      .finally(() => setExporting(false));
  }

  function toggleGroup(table: string) {
    setCollapsed((cur) => {
      const next = new Set(cur);
      if (next.has(table)) next.delete(table);
      else next.add(table);
      return next;
    });
  }

  const anyLoaded = categories.some((t) => status[t]?.loaded);
  const allLoaded = categories.every((t) => status[t]?.loaded);
  const nothingToShow = allLoaded && categories.every((t) => status[t].count === 0);

  return (
    <div>
      <PageHeader
        title="Change Log"
        subtitle="See who changed what, and when. Click a row for details."
      >
        <PageToolbar
          activeFilters={[query.trim() !== "", tableFilter !== "", userId !== "", action !== "", productId !== "", shift !== "", importOnly].filter(Boolean).length}
          onClearFilters={() => {
            setQuery("");
            setTableFilter("");
            setUserId("");
            setAction("");
            setProductId("");
            setShift("");
            setImportOnly(false);
          }}
          label="Change log"
          menus={[
            {
              id: "export",
              label: "Export",
              sections: [
                {
                  items: [
                    {
                      id: "csv",
                      label: "Export CSV",
                      icon: <DownloadIcon />,
                      disabledReason: exporting ? "Exporting…" : undefined,
                      onSelect: exportCsv,
                    },
                  ],
                },
              ],
            },
          ]}
          filters={
            <>
              <FilterSlot active={query.trim() !== ""} label="Search">
                <SearchInput
                  value={query}
                  onChange={setQuery}
                  placeholder="Search by table, action, user, or SKU…"
                />
              </FilterSlot>
              <FilterSlot active={tableFilter !== ""} label="Table">
                <Dropdown
                  className="ae-fit"
                  aria-label="Table"
                  value={tableFilter}
                  onChange={setTableFilter}
                  options={TABLE_FILTERS.map((t) => ({
                    value: t,
                    label: t ? tableLabel(t) : "All tables",
                  }))}
                />
              </FilterSlot>
              <DateRangePicker
                className="ae-fit"
                aria-label="Date range"
                from={dateFrom}
                to={dateTo}
                onChange={(from, to) => {
                  setDateFrom(from);
                  setDateTo(to);
                }}
              />
              <FilterSlot active={userId !== ""} label="User">
                <Dropdown
                  className="ae-fit"
                  aria-label="User"
                  value={userId}
                  onChange={setUserId}
                  options={[
                    { value: "", label: "All users" },
                    ...users.map((u) => ({ value: String(u.id), label: u.name })),
                  ]}
                />
              </FilterSlot>
              <FilterSlot active={action !== ""} label="Action">
                <Dropdown
                  className="ae-fit"
                  aria-label="Action"
                  value={action}
                  onChange={setAction}
                  options={[
                    { value: "", label: "All actions" },
                    { value: "CREATE", label: "Create" },
                    { value: "UPDATE", label: "Update" },
                    { value: "DELETE", label: "Delete" },
                  ]}
                />
              </FilterSlot>
              <FilterSlot active={productId !== ""} label="Product">
                <Dropdown
                  className="ae-fit"
                  aria-label="Product or SKU"
                  value={productId}
                  onChange={setProductId}
                  options={[
                    { value: "", label: "All products" },
                    ...products.map((p) => ({
                      value: String(p.id),
                      label: p.sku ? `${p.sku} · ${p.name}` : p.name,
                    })),
                  ]}
                />
              </FilterSlot>
              <FilterSlot active={shift !== ""} label="Shift">
                <Dropdown
                  className="ae-fit"
                  aria-label="Shift"
                  value={shift}
                  onChange={setShift}
                  options={[
                    { value: "", label: "Both shifts" },
                    { value: "MORNING", label: "Morning" },
                    { value: "NIGHT", label: "Night" },
                  ]}
                />
              </FilterSlot>
              {tableFilter === REPORTS_TABLE && (
                <>
                  <Dropdown
                    className="ae-fit"
                    aria-label="Report type"
                    value={reportType}
                    onChange={setReportType}
                    options={[
                      { value: "", label: "All reports" },
                      { value: "Daily Report", label: "Daily Report" },
                      { value: "Variance Report", label: "Variance Report" },
                      { value: "Audit Report", label: "Audit Report" },
                      { value: "Daily Out", label: "Daily Out" },
                    ]}
                  />
                  <Dropdown
                    className="ae-fit"
                    aria-label="Report section"
                    value={reportSection}
                    onChange={setReportSection}
                    options={[
                      { value: "", label: "Online + Offline" },
                      { value: "online", label: "Online" },
                      { value: "offline", label: "Offline" },
                      { value: "all", label: "Full (combined)" },
                    ]}
                  />
                </>
              )}
              <label style={importOnlyStyle}>
                <input
                  type="checkbox"
                  checked={importOnly}
                  onChange={(e) => setImportOnly(e.target.checked)}
                />
                From CSV import
              </label>
            </>
          }
        />
      </PageHeader>

      <Toast
        message={error}
        onDismiss={() => setError(null)}
        variant="error"
        duration={null}
      />
      {!anyLoaded && (
        <TableSkeleton headers={COLUMNS} minWidth={720} label="Loading change log…" />
      )}
      {nothingToShow && <p style={{ color: colors.subtleInk }}>No matching entries.</p>}
      {/* Mounted even while empty/loading so each category can fetch; a
          category with nothing to show renders no rows (and no header). */}
      {/* A bounded flex child (.ae-grid-fill), like every other grid page, so the
          table scrolls inside it and the page header stays put above. */}
      <div className="ae-grid-fill" style={!anyLoaded || nothingToShow ? { display: "none" } : undefined}>
        <RowGlowScroll>
          <table className="ae-table ae-cl-table" style={{ minWidth: 720 }}>
            <thead>
              <tr>
                {COLUMNS.map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {categories.map((table) => (
                <CategorySection
                  key={table}
                  table={table}
                  filters={filters}
                  filterKey={filterKey}
                  pageSize={pageSize}
                  query={query}
                  collapsed={collapsed.has(table)}
                  onToggle={() => toggleGroup(table)}
                  expanded={expanded}
                  setExpanded={setExpanded}
                  realtimeVersion={realtimeVersion}
                  onStatus={reportStatus}
                />
              ))}
            </tbody>
          </table>
        </RowGlowScroll>
      </div>
    </div>
  );
}

/// What the search box matches against, for one row.
function matchesEntry(e: ChangeLogEntry, query: string): boolean {
  return matchesSearch(
    [
      tableLabel(e.tableName),
      e.action,
      e.tableName === SYSTEM_TABLE ? changeEventLabel(e) : undefined,
      e.changedBy?.name,
      e.changedBy?.username,
      e.recordId,
      e.context?.sku,
      e.context?.productName,
      e.summary,
      e.tableName === "users" ? accountName(e) : undefined,
      e.source ? SOURCE_TAG[e.source] : undefined,
    ],
    query,
  );
}

/// One category (table) of the log: its own header with its own Previous/Next
/// at the right end, and its own page of rows. Fetches `pageSize` rows of just
/// this table, so a busy table can't crowd the others out of the page and each
/// category pages independently.
function CategorySection({
  table,
  filters,
  filterKey,
  pageSize,
  query,
  collapsed,
  onToggle,
  expanded,
  setExpanded,
  realtimeVersion,
  onStatus,
}: {
  table: string;
  filters: ChangeLogFilters;
  filterKey: string;
  pageSize: number;
  query: string;
  collapsed: boolean;
  onToggle: () => void;
  expanded: number | null;
  setExpanded: (updater: (cur: number | null) => number | null) => void;
  realtimeVersion: number;
  onStatus: (table: string, loaded: boolean, count: number) => void;
}) {
  // A new filter set (or default page size) is a different list: back to page 1.
  const fetchPage = useCallback(
    (offset: number, limit: number) =>
      listChangeLogPage({ ...filters, tableName: table }, { limit, offset, withTotal: true }).then((r) => ({
        items: r.items,
        total: r.total ?? r.items.length,
        totalCapped: r.totalCapped === true,
      })),
    // filterKey is the serialized `filters`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filterKey, table],
  );
  const list = usePagedList(fetchPage, pageSize);
  const { reload } = list;

  // A realtime event can fire in bursts while an encoder saves a sheet; wait
  // for it to settle, then re-read the page on screen.
  useEffect(() => {
    if (realtimeVersion === 0) return;
    const timer = setTimeout(reload, REFRESH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [realtimeVersion, reload]);

  const rows = useMemo(
    () => list.data?.items.filter((e) => matchesEntry(e, query)) ?? [],
    [list.data, query],
  );
  const loaded = list.data !== null || list.error !== null;
  // A category with nothing at all (for these filters) has no header.
  const hasContent = (list.total > 0 && (!query.trim() || rows.length > 0)) || list.page > 1;

  useEffect(() => {
    onStatus(table, loaded, hasContent ? Math.max(rows.length, 1) : 0);
  }, [table, loaded, hasContent, rows.length, onStatus]);

  if (!hasContent) return null;
  return (
    <>
      <tr>
        <td colSpan={COLUMNS.length} style={groupHeadingStyle}>
          {/* Always one line: the name gives way (cut with an ellipsis) before the pager does. */}
          <div className="ae-cl-grouphead" style={{ display: "flex", alignItems: "center", gap: 8, padding: "0 6px 0 0", whiteSpace: "nowrap" }}>
            <button type="button" onClick={onToggle} aria-expanded={!collapsed} style={groupToggleStyle}>
              <span aria-hidden="true">{collapsed ? "▶" : "▼"}</span>
              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{tableLabel(table)}</span>
              <span style={{ flex: "none", fontWeight: 500, color: colors.subtleInk }}>({list.total.toLocaleString()}{list.data?.totalCapped ? "+" : ""})</span>
            </button>
            <Pager
              compact
              page={list.page}
              pageSize={list.pageSize}
              total={list.total}
              totalCapped={list.data?.totalCapped}
              onPage={list.goToPage}
              onPageSize={list.setPageSize}
              loading={list.loading}
              label={`${tableLabel(table)} pages`}
            />
          </div>
        </td>
      </tr>
      {!collapsed &&
        rows.map((entry) =>
          table === SYSTEM_TABLE ? (
            <SystemChangeRow
              key={entry.id}
              entry={entry}
              expanded={expanded === entry.id}
              onToggle={() => setExpanded((cur) => (cur === entry.id ? null : entry.id))}
            />
          ) : (
            <ChangeLogRow
              key={entry.id}
              entry={entry}
              expanded={expanded === entry.id}
              onToggle={() => setExpanded((cur) => (cur === entry.id ? null : entry.id))}
            />
          ),
        )}
    </>
  );
}

/// A server-written "system" change row (e.g. Data Reset). Click to see what
/// it removed - the counts are in newValue.deleted.
function SystemChangeRow({
  entry,
  expanded,
  onToggle,
}: {
  entry: ChangeLogEntry;
  expanded: boolean;
  onToggle: () => void;
}) {
  const deleted = ((
    entry.newValue as { deleted?: Record<string, number> } | null
  )?.deleted ?? {}) as Record<string, number>;
  const counts = Object.entries(deleted);
  const phone = useReadOnlyPhone();
  return (
    <>
      <tr
        className="ae-cl-row ae-cl-row--system"
        style={{ cursor: counts.length ? "pointer" : undefined }}
        onClick={counts.length ? onToggle : undefined}
        onKeyDown={counts.length ? toggleOnKey(onToggle) : undefined}
        tabIndex={counts.length ? 0 : undefined}
        aria-expanded={counts.length ? expanded : undefined}
      >
        <td className="ae-cl-when" style={{ whiteSpace: "nowrap" }}>
          {formatStamp(entry.changedAt, phone)}
        </td>
        <td className="ae-cl-record" style={{ whiteSpace: "nowrap", color: colors.subtleInk }}>—</td>
        <td
          className="ae-cl-action"
          style={{
            textAlign: "left",
            fontWeight: 700,
            color: ACTION_COLOR[entry.action],
          }}
        >
          {changeEventLabel(entry)}
          {!phone && <SourceTag source={entry.source} />}
        </td>
        <td className="ae-cl-what" style={summaryCellStyle}>
          {phone && entry.source ? `${SOURCE_TAG[entry.source]} · ` : null}
          {counts.length
            ? `Removed ${counts.reduce((sum, [, n]) => sum + n, 0)} rows`
            : "—"}
        </td>
        <td
          className="ae-cl-by"
          style={{ textAlign: "left", whiteSpace: "nowrap", color: colors.ink }}
        >
          {entry.changedBy?.name ?? "system"}
        </td>
        <td className="ae-cl-toggle" style={{ color: colors.subtleInk }}>
          {counts.length ? (expanded ? "▲" : "▼") : ""}
        </td>
      </tr>
      {expanded && counts.length > 0 && (
        <tr>
          <td
            colSpan={COLUMNS.length}
            style={{
              padding: "8px 12px 16px",
              background: colors.paperAlt,
              borderBottom: `0.5px solid ${colors.border}`,
            }}
          >
            <table className="ae-table ae-cl-detail" style={{ fontSize: "calc(12.5px * var(--ae-fs, 1))" }}>
              <thead>
                <tr>
                  {["Removed", "Rows"].map((h) => (
                    <th key={h} style={{ padding: "3px 10px" }}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {counts.map(([key, count]) => (
                  <tr key={key}>
                    <td
                      style={{
                        textAlign: "left",
                        padding: "3px 10px",
                        color: colors.ink,
                      }}
                    >
                      {key}
                    </td>
                    <td style={{ padding: "3px 10px", fontWeight: 600 }}>
                      {count}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </>
  );
}

function ChangeLogRow({
  entry,
  expanded,
  onToggle,
}: {
  entry: ChangeLogEntry;
  expanded: boolean;
  onToggle: () => void;
}) {
  // The server's friendly-named diff; diffFields only for a row without one.
  const diffs = entry.changes ?? diffFields(entry.oldValue, entry.newValue);
  const phone = useReadOnlyPhone();

  return (
    <>
      <tr
        className="ae-cl-row"
        style={{ cursor: "pointer" }}
        onClick={onToggle}
        onKeyDown={toggleOnKey(onToggle)}
        tabIndex={0}
        aria-expanded={expanded}
      >
        <td className="ae-cl-when" style={{ whiteSpace: "nowrap" }}>
          {formatStamp(entry.changedAt, phone)}
        </td>
        <td className="ae-cl-record" style={{ textAlign: "left" }}>
          {entry.tableName === REPORTS_TABLE
            ? "Generated report"
            : entry.tableName === "users"
              ? `User · ${accountName(entry)}`
              : <RecordCell entry={entry} phone={phone} />}
        </td>
        <td
          className="ae-cl-action"
          style={{
            textAlign: "left",
            fontWeight: 700,
            color: ACTION_COLOR[entry.action],
          }}
        >
          {entry.action}
          {!phone && <SourceTag source={entry.source} />}
          {!phone && entry.causedById != null && (
            <span
              style={sourceTagStyle}
              title={`Made by the system as a consequence of change #${entry.causedById} (the carried-forward opening stock was re-derived)`}
            >
              Auto · from #{entry.causedById}
            </span>
          )}
        </td>
        <td className="ae-cl-what" style={summaryCellStyle}>
          {phone && (entry.source || entry.causedById != null) ? (
            <span style={{ color: colors.subtleInk }}>{entry.source ? SOURCE_TAG[entry.source] : "Auto"} · </span>
          ) : null}
          {entry.summary ?? ""}
        </td>
        <td
          className="ae-cl-by"
          style={{ textAlign: "left", whiteSpace: "nowrap", color: colors.ink }}
        >
          {entry.changedBy?.name ?? "system"}
        </td>
        <td className="ae-cl-toggle" style={{ color: colors.subtleInk }}>{expanded ? "▲" : "▼"}</td>
      </tr>
      {expanded && (
        <tr>
          <td
            colSpan={COLUMNS.length}
            style={{
              padding: "8px 12px 16px",
              background: colors.paperAlt,
              borderBottom: `0.5px solid ${colors.border}`,
            }}
          >
            {diffs.length === 0 ? (
              <span style={{ fontSize: "calc(12.5px * var(--ae-fs, 1))", color: colors.subtleInk }}>
                {entry.action === "CREATE"
                  ? "New record - no prior value to compare."
                  : "No field-level differences recorded."}
              </span>
            ) : (
              <table className="ae-table ae-cl-detail" style={{ fontSize: "calc(12.5px * var(--ae-fs, 1))" }}>
                <thead>
                  <tr>
                    {["Field", "Before", "After"].map((h) => (
                      <th key={h} style={{ padding: "3px 10px" }}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {diffs.map((d) => (
                    <tr key={d.key}>
                      <td
                        style={{
                          textAlign: "left",
                          padding: "3px 10px",
                          color: colors.ink,
                        }}
                      >
                        {d.label}
                      </td>
                      <td style={{ padding: "3px 10px" }}>{d.before}</td>
                      <td style={{ padding: "3px 10px", fontWeight: 600 }}>
                        {d.after}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

/// Enter/Space on a focused row toggles it, like a click.
function toggleOnKey(onToggle: () => void) {
  return (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onToggle();
    }
  };
}

/// The account a "users" change row is about (names live in the snapshots).
function accountName(entry: ChangeLogEntry): string {
  const v = (entry.newValue ?? entry.oldValue) as {
    username?: string;
    name?: string;
  } | null;
  return v?.username ?? v?.name ?? `#${entry.recordId}`;
}

/// Marks bulk changes - a CSV import or a data reset - so they stand apart
/// from a single manual edit.
function SourceTag({ source }: { source?: "import" | "reset" | null }) {
  if (!source) return null;
  return (
    <span style={sourceTagStyle} title="Bulk change, not a single manual edit">
      {SOURCE_TAG[source]}
    </span>
  );
}

const IGNORED_FIELDS = new Set(["id", "createdAt", "updatedAt"]);

/// Only the fields that actually changed - not the whole record - so a
/// one-cell edit shows as a one-row diff instead of a wall of unchanged JSON.
function diffFields(
  oldValue: unknown,
  newValue: unknown,
): { key: string; label: string; before: string; after: string }[] {
  const oldObj = (oldValue ?? {}) as Record<string, unknown>;
  const newObj = (newValue ?? {}) as Record<string, unknown>;
  const keys = new Set([...Object.keys(oldObj), ...Object.keys(newObj)]);

  const diffs: { key: string; label: string; before: string; after: string }[] =
    [];
  for (const key of keys) {
    if (IGNORED_FIELDS.has(key)) continue;
    const before = oldObj[key];
    const after = newObj[key];
    if (String(before ?? "") === String(after ?? "")) continue;
    diffs.push({
      key,
      label: key,
      before: before === undefined ? "—" : String(before),
      after: after === undefined ? "—" : String(after),
    });
  }
  return diffs;
}

const groupHeadingStyle: CSSProperties = {
  textAlign: "left",
  padding: "0",
  fontSize: "calc(13px * var(--ae-fs, 1))",
  fontWeight: 700,
  color: colors.ink,
  borderBottom: `0.5px solid ${colors.border}`,
  background: colors.paperAlt,
};

const groupToggleStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  flex: 1,
  minWidth: 0,
  padding: "6px 6px",
  border: "none",
  background: "transparent",
  color: "inherit",
  font: "inherit",
  textAlign: "left",
  cursor: "pointer",
};

const importOnlyStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  fontSize: "calc(13px * var(--ae-fs, 1))",
  color: colors.ink,
  padding: "0 8px",
  whiteSpace: "nowrap",
  cursor: "pointer",
};

const summaryCellStyle: CSSProperties = {
  textAlign: "left",
  color: colors.ink,
};

const sourceTagStyle: CSSProperties = {
  display: "inline-block",
  marginLeft: 8,
  padding: "1px 7px",
  borderRadius: 999,
  border: `0.5px solid ${colors.border}`,
  background: colors.paperAlt,
  color: colors.subtleInk,
  fontSize: "calc(11px * var(--ae-fs, 1))",
  fontWeight: 600,
  whiteSpace: "nowrap",
};
