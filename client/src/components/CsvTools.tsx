import { useBusyAction } from "../hooks/useBusyAction";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { downloadCsv, parseCsv, toCsv } from "../utils/csv";
import { pickSheetForDate, readXlsx } from "../utils/xlsx";
import { splitCombinedSheet, type SheetProduct } from "../utils/combinedSheet";
import { planProductSync } from "../utils/productSync";
import { syncProducts } from "../api/products";
import { importHistoryCsv } from "../utils/importHistoryCsv";
import {
  categoryKey,
  findHeaderRowIndex,
  findMatchingProduct,
  findProductColumnIndex,
  FUZZY_MATCH_THRESHOLD,
  fuzzyScore,
  matchColumnIndexes,
  unmatchedColumns,
  type ImportableColumn,
} from "../utils/importMatch";
import { parsePastedCell } from "../utils/gridPaste";
import { downloadExcel, toExcelTable } from "../utils/excel";
import { downloadTablePdf } from "../utils/tablePdf";
import { pdfFileName, stockGridSection } from "../utils/pdfTables";
import { formatDateDisplay, formatRelativeTime, localDateStamp } from "../utils/dateFormat";
import type { Product, Shift, StockLocation } from "../types";
import { DatePicker } from "./DatePicker";
import { Dropdown } from "./Dropdown";
import { ShiftFilter } from "./ShiftFilter";
import { getCurrentShiftAndDate, isWholeDayMode, shiftWithWord } from "../utils/shift";
import {
  ClearIcon,
  DownloadIcon,
  HistoryIcon,
  PrinterIcon,
  UploadIcon,
} from "./icons";
import {
  createImportBatch,
  deleteImportBatch,
  finalizeImportBatch,
  listImportBatches,
  type ImportBatchSummary,
} from "../api/importBatches";
import { Toast, type ToastVariant } from "./Toast";
import { useTopProgress } from "../hooks/useTopProgress";
import { LoadingOverlay, Spinner } from "./Spinner";
import { Modal } from "./Modal";
import { ConfirmDialog } from "./ConfirmDialog";
import { PendingChangesPreview } from "./PendingChangesPreview";
import type { PendingChangeDetail } from "../hooks/usePendingEntryChanges";
import { Button } from "./ui";
import { colors } from "../theme";

// Same shape as importMatch.ts's ImportableColumn (which is what actually
// drives the header matching now - see handleImportFile below); kept as its
// own named type since callers (stockColumns.ts, GridColumn in
// StockGrid.tsx) already import CsvColumn by this name.
export type CsvColumn = ImportableColumn;

/// One row of the Review modal's matched list - a row that resolved to a
/// product AND had at least one value that actually differs from what's
/// currently on the grid (same "only include changed values" rule the old
/// inline import used).
interface MatchedImportRow {
  productId: number;
  productName: string;
  category: string;
  changes: Record<string, number>;
  /// From validateImport, if the caller supplied one - an advisory "this
  /// will likely be rejected at Save" reason, surfaced in the Review modal
  /// before the user ever clicks Save. Never blocks staging or Save itself
  /// (see validateImport's own doc comment on CsvToolsProps) - purely a
  /// heads-up so the eventual save failure isn't a surprise.
  warning?: string;
  /// A count the file leaves blank, read as 0 (blankAsZero). Flagged in the
  /// Review modal: at a starting count, a blank cell is far more likely "not
  /// counted" than "counted as none", and saving it would start the product at 0.
  fromBlank?: boolean;
}

/// One row of the Review modal's unmatched list - every row that failed to
/// resolve to a product, not just a truncated handful of examples, since
/// this is now a scrollable list a user can act on rather than a one-line
/// toast.
interface UnmatchedImportRow {
  productName: string;
  category?: string;
  rawLineIndex: number;
}

/// A cell that has something in it, but not a figure that can be imported
/// ("12 pcs", "#N/A", a negative count). Listed in the Review modal, so it is
/// never mistaken for a row that simply did not change.
interface UnreadableCell {
  productName: string;
  label: string;
  text: string;
}

interface ImportReview {
  matchedRows: MatchedImportRow[];
  unmatchedRows: UnmatchedImportRow[];
  unreadable: UnreadableCell[];
  /// Labels of columns this grid reads on import that weren't found
  /// anywhere in this file's header row at all (see unmatchedColumns) -
  /// distinct from a column that matched but had a blank cell for one row.
  missingColumns: string[];
  /// Rows of a combined Online + Offline file that belong to the other
  /// location and were not read (0 for a plain file).
  skippedOtherSection: number;
  /// Every product in a consolidated sheet, in the sheet's order - what the
  /// product list can be synced to (empty for any other file).
  sheetProducts: SheetProduct[];
}

/// Everything handleConfirmImport/acceptSuggestion need to re-derive a diff
/// after parsing has already finished and control has moved to the Review
/// modal - kept out of ImportReview's own state (whose shape is just what
/// the modal displays) and out of React state entirely, since it never
/// drives a render itself.
interface ImportParseContext {
  lines: string[][];
  columnIndexes: { key: string; idx: number }[];
  unchangedCount: number;
  fileName: string;
}

/// What the review modal's own Save actually staged, kept around just long
/// enough for a one-shot "Undo Import" (Section 3.1) - same lifetime as
/// `busy`/`message` (component state, not sessionStorage): fine to lose on
/// navigation/reload, same as the rest of an in-progress import would be.
interface ImportBatch {
  fileName: string;
  importedAt: number;
  /// productId -> key -> what Save changed it from/to, exactly as staged -
  /// used both to revert (oldValue) and to check nothing's touched the cell
  /// since (newValue, compared against getPendingValue). oldValue is the figure
  /// typed before the import if there was one, else the saved one, and "" for a
  /// cell that had neither: reverting it to 0 would record a count nobody made.
  entries: Record<
    number,
    Record<string, { oldValue: number | ""; newValue: number }>
  >;
}

/// Imperative handle so a page's own whole-grid Save (handleSaveAll, not
/// this component's review-modal Save) can tell CsvTools its last import
/// batch has actually been committed to the server and is no longer
/// "pending" - see notifyCommitted's own doc comment below for why this
/// can't just be inferred locally.
export interface CsvToolsHandle {
  notifyCommitted: () => void;
}

function bestFuzzyMatch(
  name: string,
  candidates: Product[],
): { product: Product; score: number } | null {
  let best: { product: Product; score: number } | null = null;
  for (const product of candidates) {
    const score = fuzzyScore(name, product.name);
    if (!best || score > best.score) best = { product, score };
  }
  return best && best.score >= FUZZY_MATCH_THRESHOLD ? best : null;
}

/// Which sheet an import belongs to. When a page passes one, clicking Import
/// first opens a dialog to confirm/change it, and the Review modal and result
/// toast then name it, so it is always clear what an import went into.
export interface ImportTarget {
  date: string;
  shift: Shift;
  location: StockLocation;
}

function describeTarget(t: ImportTarget): string {
  return `${formatDateDisplay(t.date)} · ${shiftWithWord(t.shift)} · ${t.location}`;
}

interface CsvToolsProps {
  filenamePrefix: string;
  date: string;
  rows: { product: Product; entry: Record<string, unknown> }[];
  columns: CsvColumn[];
  /// Applies one imported row's editable values (already resolved to a
  /// productId) - the caller owns saving it and merging the result into
  /// local state, exactly like a manual cell edit would. "Undo Import"
  /// reuses this same callback (see handleUndoImport) - reverting a cell is
  /// just staging its old value back through the normal path (and omits
  /// batchId, below - an in-progress Undo has nothing to do with Import
  /// History, which only tracks what's actually been Saved to the server).
  ///
  /// `batchId` is this Review modal's Import History entry (see
  /// handleConfirmImport) - the caller threads it through to whatever it
  /// eventually saves with, so a row that's still only staged, not yet
  /// Saved for real, stays attributed to the import that proposed it until
  /// either Save commits it (tagging the server write) or something else
  /// changes that exact cell first (which un-attributes it - see each
  /// page's own handleCommit/onChange).
  ///
  /// A value is "" only from "Undo Import", for a cell that was empty before
  /// the import: stage it as empty. (Written as a method, not a property, so a
  /// page whose handler is typed for numbers only still fits.)
  onImportRow(
    productId: number,
    values: Record<string, number | "">,
    batchId?: number,
  ): Promise<void>;
  /// Whatever the caller's own pending-changes state currently has staged
  /// for this exact cell, or undefined if nothing is - CsvTools has no
  /// direct access to that state itself. Used only by "Undo Import" to
  /// check a cell hasn't been touched by something else (a manual edit, a
  /// second import) since this one staged it, before reverting it.
  getPendingValue: (productId: number, key: string) => number | undefined;
  /// Optional advisory pre-check, run once per matched row while building
  /// the Review modal (and again when a fuzzy suggestion is accepted) -
  /// returns a warning string if this row's changes would likely be
  /// refused or flagged server-side (e.g. the result would end below zero
  /// stock, which saves but blocks Finish Day), or undefined if it looks fine. Purely informational: this can't see everything the
  /// real save considers (a concurrent edit, the exact instant it runs), so
  /// it can under- or over-warn - it never blocks staging or Save, only
  /// surfaces the reason before Save is clicked instead of only after it
  /// fails. Omit entirely on a page with no such risk to check for.
  validateImport?: (
    productId: number,
    changes: Record<string, number>,
  ) => string | undefined;
  /// Writers only - readers can still Export but shouldn't see Import.
  canImport: boolean;
  /// The date/shift/location the page is currently showing. When set,
  /// Import opens a target dialog first (see ImportTarget).
  importTarget?: ImportTarget;
  /// Called when the dialog's choice differs from importTarget - the page
  /// applies it so the grid shows exactly the sheet being imported into.
  onImportTargetChange?: (target: ImportTarget) => void;
  /// Locations the dialog offers. One entry (or none) locks the location.
  importLocations?: StockLocation[];
  /// What the dialog's date picker treats as "today" (business date).
  importTodayValue?: string;
  /// Which column keys Import reads. Defaults to just Opening Stock (the
  /// Online/Offline Entry behavior). Manual Count passes ["manualCount"] so
  /// it reads that column and never Remaining Stock.
  importKeys?: string[];
  /// Supervisor/Admin: a consolidated sheet may add its new products and apply
  /// its category/product order from the Review modal. Others see what differs.
  canManageProducts?: boolean;
  /// Called after the product list was changed so the page reloads its rows.
  onProductsChanged?: () => void;
  /// When true, a blank cell in an imported column counts as 0 instead of
  /// being skipped, and a value is "changed" whenever the current one is
  /// unset (null) or different - so a confirmed 0 is still staged.
  blankAsZero?: boolean;
  /// Hide the Export segment - e.g. a page that already has its own Export
  /// control and only wants this component for Import. Defaults to shown.
  showExport?: boolean;
  /// Hide the PDF segment - e.g. a page that already has its own PDF/print
  /// button and only wants this component for Import, so it isn't shown
  /// twice. Defaults to shown.
  showPdf?: boolean;
  /// Keeps the toolbar footprint stable while a grid is loading.
  disabled?: boolean;
  /// Disables just the PDF segment (Export/Import stay usable) - e.g. a
  /// page with unsaved edits, where a PDF taken now wouldn't reflect them
  /// yet. Defaults to false.
  pdfDisabled?: boolean;
  /// Runs before PDF/print - on the data entry pages this is where an
  /// unsaved-changes confirmation lives (Section 3.1), since printing the
  /// current page can otherwise ship a PDF of edits that were never
  /// actually saved. Resolving false cancels the print. Omit entirely on
  /// pages with nothing to stage first (e.g. read-only reports) - print
  /// then proceeds unconditionally, same as before this existed.
  onBeforePrint?: () => boolean | Promise<boolean>;
  /// "csv" (default) keeps the plain, re-importable .csv this grid's Import
  /// segment expects. "excel" instead downloads a real .xls file Excel opens
  /// directly - for read-only tables (Total Stocks, Manual Count) that never
  /// import, so their export doesn't need to stay in a round-trippable
  /// format. Ignored when `canImport` is true, since re-import always parses
  /// CSV, never this .xls.
  exportFormat?: "csv" | "excel";
  /// What the PDF segment produces. The PDF is built from the same `rows` and
  /// `columns` as Export (via utils/tablePdf.ts, not by printing the page),
  /// so all the formats agree. Everything here is optional - the title
  /// defaults to the file prefix and the subtitle to the date.
  pdf?: {
    title?: string;
    subtitle?: string;
    /// Small extra lines under the subtitle (e.g. active filters).
    notes?: string[];
    /// Which value columns get subtotals / a grand total. Defaults to all.
    sumKeys?: string[];
    /// Tints rows whose value under this key is non-zero (e.g. "variance").
    flagKey?: string;
  };
}

/// One row of the Review modal's unmatched list - the raw name/category the
/// file had, plus a fuzzy "did you mean" suggestion computed fresh on every
/// render (so it always reflects the current product list) that the user
/// can accept to fold this row into the matched list above.
function UnmatchedImportRowView({
  row,
  candidates,
  onAccept,
}: {
  row: UnmatchedImportRow;
  candidates: Product[];
  onAccept: (rawLineIndex: number, product: Product) => void;
}) {
  const suggestion = bestFuzzyMatch(row.productName, candidates);
  return (
    <div
      style={{ padding: "8px 0", borderBottom: `0.5px solid ${colors.border}` }}
    >
      <div style={{ fontSize: "calc(13px * var(--ae-fs, 1))", color: colors.ink }}>
        “{row.productName}”
        {row.category ? (
          <span style={{ color: colors.subtleInk }}> in “{row.category}”</span>
        ) : null}
      </div>
      {suggestion ? (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            marginTop: 4,
            fontSize: "calc(12.5px * var(--ae-fs, 1))",
            color: colors.subtleInk,
          }}
        >
          <span>Use “{suggestion.product.name}” instead?</span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => onAccept(row.rawLineIndex, suggestion.product)}
          >
            Accept
          </Button>
        </div>
      ) : (
        <div style={{ marginTop: 4, fontSize: "calc(12.5px * var(--ae-fs, 1))", color: colors.subtleInk }}>
          No match found.
        </div>
      )}
    </div>
  );
}

const targetFieldStyle = {
  display: "grid",
  gridTemplateColumns: "90px 1fr",
  alignItems: "center",
  gap: 10,
  fontSize: "calc(13px * var(--ae-fs, 1))",
  color: colors.ink,
} as const;

/// Highlighted "this import goes into ..." line - shown in the target dialog
/// and again at the top of the Review modal.
function ImportTargetBanner({ label }: { label: string }) {
  return (
    <div
      style={{
        margin: "14px 0 0",
        padding: "8px 10px",
        border: `0.5px solid ${colors.red}`,
        borderRadius: 4,
        background: colors.warningBg,
        fontSize: "calc(13px * var(--ae-fs, 1))",
        fontWeight: 600,
        color: colors.ink,
      }}
    >
      Importing into: {label}
    </div>
  );
}

/**
 * Export always dumps every column (Section 3.1's Excel-like round-trip
 * file). Import is narrower: it only ever reads and writes Opening Stock
 * (from that file's own Opening Stock or, more commonly, its Remaining
 * Stock / ending-balance column - see handleImportFile). Every other cell
 * (Stock In/Out, Production, per-destination delivery, Upsell, Backloads)
 * starts at 0 each day and is meant to be entered fresh as that day's real
 * activity happens - re-importing an old file must never fabricate those
 * from a different day's own figures. Encoders still get a real file they
 * can open in Excel and re-import purely to seed/correct Opening Stock from
 * existing data (e.g. the last pre-system report, or a day that had none).
 */
export const CsvTools = forwardRef<CsvToolsHandle, CsvToolsProps>(
  function CsvTools(
    {
      filenamePrefix,
      date,
      rows,
      columns,
      onImportRow,
      getPendingValue,
      validateImport,
      canImport,
      importTarget,
      onImportTargetChange,
      importLocations,
      importTodayValue,
      importKeys = ["openingStock"],
      canManageProducts = false,
      onProductsChanged,
      blankAsZero = false,
      showExport = true,
      showPdf = true,
      disabled = false,
      pdfDisabled = false,
      onBeforePrint,
      exportFormat = "csv",
      pdf,
    },
    ref,
  ) {
    const fileInputRef = useRef<HTMLInputElement>(null);
    const progress = useTopProgress();
    const pdfAction = useBusyAction();
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<string | null>(null);
    const [messageVariant, setMessageVariant] = useState<ToastVariant>("info");
    // Parsing (busy) and Save (savingImport) are two separate, sequential
    // steps now - see handleImportFile/handleConfirmImport - so each gets its
    // own in-flight flag rather than one covering both.
    const [importReview, setImportReview] = useState<ImportReview | null>(null);
    const [savingImport, setSavingImport] = useState(false);
    // Product sync from a consolidated sheet (see the Review modal).
    const [confirmSync, setConfirmSync] = useState(false);
    const [syncing, setSyncing] = useState(false);
    // New sheet rows the admin said are an existing product (row key -> id):
    // that product is renamed to the sheet's spelling instead of a duplicate
    // being added.
    const [links, setLinks] = useState<Record<string, number>>({});
    // The file being reviewed, so it can be read again once the product list
    // changed (new products can then match), and the product list it was read
    // against.
    const reviewFileRef = useRef<File | null>(null);
    const reimportRef = useRef<{ file: File; signature: string } | null>(null);
    const rowsSignature = rows
      .map((r) => `${r.product.id}:${r.product.category}:${r.product.name}`)
      .join("|");
    const syncPlan = useMemo(
      () =>
        importReview && importReview.sheetProducts.length > 0
          ? planProductSync(
              importReview.sheetProducts,
              rows.map((r) => r.product),
              links,
            )
          : null,
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [importReview?.sheetProducts, rowsSignature, links],
    );
    // Same full-screen percent ring the pages' own Save uses (LoadingOverlay),
    // so importing, undoing an import and saving all look identical.
    const [overlay, setOverlay] = useState<{
      label: string;
      percent: number;
    } | null>(null);
    const importContextRef = useRef<ImportParseContext | null>(null);
    // The most recent review-modal Save, revertible via "Undo Import" until
    // either a second import overwrites it (one level only, same rule as the
    // page's own per-save Undo) or notifyCommitted says it's been superseded
    // by a real, already-saved edit (see CsvToolsHandle above).
    const [lastImportBatch, setLastImportBatch] = useState<ImportBatch | null>(
      null,
    );
    // Whether the *current* toast message is the one "Undo Import" belongs to
    // - kept separate from lastImportBatch itself (which can outlive its own
    // toast) so the action doesn't show up again next to some later, unrelated
    // message while a stale-but-not-yet-superseded batch still exists.
    const [showUndoImport, setShowUndoImport] = useState(false);
    const undoInFlightRef = useRef(false);
    // Target dialog draft (null = closed) and the label of the sheet the
    // current review/import belongs to.
    const [targetDraft, setTargetDraft] = useState<ImportTarget | null>(null);
    const [reviewLabel, setReviewLabel] = useState<string | null>(null);
    // Import History (Section: CSV import into Manual Count) - a lightweight
    // modal next to Import itself, not a separate page, since it's purely an
    // accessory to the Import button it sits beside. null batches = either not
    // opened yet or still loading (distinguished from historyError below).
    const [showHistory, setShowHistory] = useState(false);
    const [historyBatches, setHistoryBatches] = useState<
      ImportBatchSummary[] | null
    >(null);
    const [historyError, setHistoryError] = useState<string | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
    const [deletingId, setDeletingId] = useState<number | null>(null);
    // A file picked while the grid is still loading the newly chosen sheet is
    // held here and parsed as soon as that data is ready (see effect below).
    const pendingFileRef = useRef<File | null>(null);
    useEffect(() => {
      if (!disabled && pendingFileRef.current) {
        const file = pendingFileRef.current;
        pendingFileRef.current = null;
        void handleImportFile(file);
      }
      // handleImportFile is re-created every render; only `disabled` matters.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [disabled]);
    const asExcel = exportFormat === "excel" && !canImport;

    useImperativeHandle(ref, () => ({
      // Called by the page's own whole-grid Save (handleSaveAll), never by
      // anything in this file - once that Save actually commits an imported
      // cell to the server, lastImportBatch's "oldValue -> newValue" is no
      // longer describing a pending edit at all, so re-staging oldValue via
      // Undo Import at that point would create a brand-new, real change
      // instead of just dropping a still-pending one back to baseline.
      notifyCommitted: () => {
        setLastImportBatch(null);
        setShowUndoImport(false);
      },
    }));

    async function handleExport() {
      if (asExcel) {
        // The real SKU code gets its own column here, alongside the product
        // name - unlike the CSV path below, nothing re-imports an Excel
        // export, so there's no "SKU" alias to preserve for a parser to match
        // against (see handleImportFile's productIdx lookup).
        const headers = [
          "Category",
          "SKU",
          "Product",
          ...columns.map((c) => c.label),
        ];
        const dataRows = rows.map((r) => [
          r.product.category,
          r.product.sku ?? "",
          r.product.name,
          ...columns.map((c) => String(r.entry[c.key] ?? 0)),
        ]);
        const excelName = `${filenamePrefix}-${date}.xls`;
        downloadExcel(excelName, toExcelTable(headers, dataRows));
        return;
      }
      // Uppercased to match the convention of the files people re-import (a
      // spreadsheet edited outside the app tends to use ALL-CAPS headers) -
      // parsing already lowercases before comparing (see handleImportFile),
      // so this is purely cosmetic and doesn't affect what re-imports. "SKU"
      // here is still the product name, not the real sku code - re-import
      // matches products by this column (see productIdx below) and the code
      // alone isn't always present/typed by whoever edited the file offline.
      const headers = ["Category", "SKU", ...columns.map((c) => c.label)].map(
        (h) => h.toUpperCase(),
      );
      const dataRows = rows.map((r) => [
        r.product.category,
        r.product.name,
        ...columns.map((c) => String(r.entry[c.key] ?? 0)),
      ]);
      const csvName = `${filenamePrefix}-${date}.csv`;
      downloadCsv(csvName, toCsv(headers, dataRows));
    }

    async function handlePdf() {
      if (onBeforePrint && !(await onBeforePrint())) return;
      const pdfName = pdfFileName(filenamePrefix, date);
      try {
        // No real byte/row progress for a synchronous local PDF build (Section:
        // Loading system) - track() eases the bar toward 90% and holds it
        // there for as long as this actually takes, instead of a fake timer.
        await progress.track(() =>
          downloadTablePdf({
            filename: pdfName,
            title:
              pdf?.title ??
              filenamePrefix
                .replace(/-/g, " ")
                .replace(/\b\w/g, (c) => c.toUpperCase()),
            subtitle: pdf?.subtitle ?? formatDateDisplay(date),
            notes: pdf?.notes,
            sections: [
              stockGridSection(rows, columns, {
                sumKeys: pdf?.sumKeys,
                flagKey: pdf?.flagKey,
              }),
            ],
          }),
        );
      } catch (err) {
        setMessage(
          err instanceof Error ? `PDF failed: ${err.message}` : "PDF failed",
        );
        setMessageVariant("error");
        setShowUndoImport(false);
      }
    }

    /// One file line -> the values that differ from `entry`. A blank cell is
    /// skipped normally, or read as 0 when blankAsZero is set (Manual Count).
    /// With blankAsZero an unset current value (null/blank, "not counted yet")
    /// always differs from an imported 0, so the zero is really staged.
    /// Figures are read the way a pasted cell is ("1,234" is 1234); what cannot
    /// be read goes to `unreadable`.
    function diffImportLine(
      line: string[],
      columnIndexes: { key: string; idx: number }[],
      product: Product,
      entry: Record<string, unknown>,
    ): { changes: Record<string, number>; unreadable: UnreadableCell[] } {
      const changes: Record<string, number> = {};
      const unreadable: UnreadableCell[] = [];
      for (const { key, idx } of columnIndexes) {
        const cell = parsePastedCell(line[idx] ?? "");
        if (cell.kind === "blank" && !blankAsZero) continue;
        if (cell.kind === "invalid") {
          unreadable.push({
            productName: product.name,
            label: columns.find((c) => c.key === key)?.label ?? key,
            text: line[idx].trim(),
          });
          continue;
        }
        const parsed = cell.kind === "blank" ? 0 : cell.value;
        const cur = entry[key];
        const unset = cur === null || cur === undefined || cur === "";
        const differs =
          blankAsZero && unset ? true : parsed !== Number(cur ?? 0);
        if (differs) changes[key] = parsed;
      }
      return { changes, unreadable };
    }

    /// Whether any imported cell of this line is blank (and so read as 0).
    function hasBlankCell(
      line: string[],
      columnIndexes: { key: string; idx: number }[],
    ): boolean {
      return (
        blankAsZero &&
        columnIndexes.some(({ idx }) => (line[idx] ?? "").trim() === "")
      );
    }

    async function handleImportFile(file: File) {
      setBusy(true);
      setMessage(null);
      setShowUndoImport(false);
      try {
        // A .xlsx is read straight from the workbook (the daily consolidated
        // file has one sheet per day - the one dated like the import target is
        // used); anything else is CSV text.
        const parsed = /\.xlsx$/i.test(file.name)
          ? pickSheetForDate(
              await readXlsx(await file.arrayBuffer()),
              importTarget?.date,
            ).rows
          : parseCsv(await file.text());
        if (parsed.length < 2) throw new Error("File has no data rows");

        // A combined Online + Offline workbook holds both tables in one sheet;
        // read only the section for the location being imported, and say what
        // was left out. A plain single-table file passes through unchanged.
        const importLocation =
          importTarget?.location === "ONLINE" ||
          importTarget?.location === "OFFLINE"
            ? importTarget.location
            : null;
        const split = importLocation
          ? splitCombinedSheet(parsed, importLocation)
          : null;
        if (split?.combined && split.table.length < 2) {
          throw new Error(
            `This file has no ${importLocation} section (found: ${split.sectionsFound.join(", ")}). Pick the matching location and try again.`,
          );
        }
        const table = split?.combined ? split.table : parsed;
        const skippedOtherSection = split?.combined ? split.skippedRows : 0;

        // See findHeaderRowIndex's own doc comment: a file that's been
        // round-tripped through Excel (or had a title/blank row pasted above
        // it - exactly what the monthly report's own layout looks like) can
        // push the real column headers down a row or two. Some real-world
        // exports (Section 8.1) header this column "Products" (plural) rather
        // than "Product" - both spellings (and this app's own "SKU"/"SKUs",
        // per the Section 4.1 renaming) are accepted so neither an old export
        // nor the current business file fails to import.
        const headerRowIdx = findHeaderRowIndex(table);
        if (headerRowIdx === -1)
          throw new Error(
            'Expected a "SKU" (or "Product") column - re-export the grid and edit that file',
          );

        const header = table[headerRowIdx].map((h) => h.trim().toLowerCase());
        const productIdx = findProductColumnIndex(header);
        const categoryIdx = header.indexOf("category");

        // Import only ever writes Opening Stock. Every other cell (Stock In/
        // Out, Production, per-destination delivery, Upsell, Backloads, ...)
        // starts at 0 each day and is meant to be entered fresh as that day's
        // real activity happens - importing a past day's own figures for
        // those onto a different day would silently fabricate movements that
        // never happened on the day being seeded. A file's Remaining Stock
        // (or an Opening Stock column of its own) is the one figure that's
        // legitimately "existing data" to carry over.
        const importedColumns = columns.filter((c) =>
          importKeys.includes(c.key),
        );
        const columnIndexes = matchColumnIndexes(importedColumns, header);
        // Whether Opening Stock itself wasn't found in this file at all -
        // worth a heads-up, since every row will otherwise just look
        // "unchanged" with no indication why (see the toast message below).
        const missingColumns = unmatchedColumns(importedColumns, header);

        const matchedRows: MatchedImportRow[] = [];
        const unmatchedRows: UnmatchedImportRow[] = [];
        const unreadable: UnreadableCell[] = [];
        let unchanged = 0;
        // Some monthly reports (see Section 8.1) have no Category column at
        // all - instead a category shows up as its own row (e.g.
        // "PREMIUM (350 ML)") with every stat column left blank, followed by
        // that category's products. Track the most recent one of those as an
        // implied category so a product name that repeats across sections
        // (e.g. "Toyo Mansi" exists in three different ones) still resolves
        // to the right SKU instead of whichever same-named row happens to
        // come first.
        let currentCategory: string | undefined;
        // The authoritative set of category names actually in the product
        // list, normalized the same way as everything else - checked first,
        // below, because a "blank stat columns" check alone isn't reliable:
        // the online report's own "Class A (Gallon)" header row carries stray
        // Production/Fulfillment/RTS subtotal figures (a spreadsheet
        // artifact), not blanks, but it's still a section header, not a
        // product named "Class A (Gallon)".
        const knownCategoryNames = new Set(
          rows.map((r) => categoryKey(r.product.category)),
        );
        const importLines = table.slice(headerRowIdx + 1);
        for (const [rawLineIndex, line] of importLines.entries()) {
          const productName = line[productIdx]?.trim();
          if (!productName) continue;

          if (
            categoryIdx === -1 &&
            knownCategoryNames.has(categoryKey(productName))
          ) {
            currentCategory = productName;
            continue;
          }

          const hasAnyData = line.some(
            (cell, i) =>
              i !== productIdx && i !== categoryIdx && cell.trim() !== "",
          );
          // With blankAsZero, an all-blank row that is really a product (its
          // Manual Count was just left empty) is a 0 count, not a section header.
          const isBlankProductRow =
            blankAsZero &&
            !hasAnyData &&
            !!findMatchingProduct(
              rows,
              productName,
              categoryIdx !== -1 ? line[categoryIdx]?.trim() : currentCategory,
            );
          if (!hasAnyData && !isBlankProductRow) {
            if (categoryIdx === -1) currentCategory = productName;
            continue;
          }

          const category =
            categoryIdx !== -1 ? line[categoryIdx]?.trim() : currentCategory;
          // See findMatchingProduct's own doc comment (utils/importMatch.ts)
          // for why this normalizes both sides and matches on category too,
          // when known.
          const match = findMatchingProduct(rows, productName, category);
          if (!match) {
            unmatchedRows.push({ productName, category, rawLineIndex });
            continue;
          }

          // Only include values that actually differ from what's already on
          // the grid. A round-tripped export (open in Excel, tweak one cell,
          // re-import) otherwise resubmits every unchanged "0" as a real edit -
          // 60+ redundant writes (and change-log entries) for what's really a
          // one-cell correction.
          const { changes, unreadable: bad } = diffImportLine(
            line,
            columnIndexes,
            match.product,
            match.entry,
          );
          unreadable.push(...bad);
          if (Object.keys(changes).length === 0) {
            if (bad.length === 0) unchanged++;
            continue;
          }

          matchedRows.push({
            productId: match.product.id,
            productName: match.product.name,
            category: match.product.category,
            changes,
            warning: validateImport?.(match.product.id, changes),
            fromBlank: hasBlankCell(line, columnIndexes),
          });
        }

        // Everything past this point (accepting a suggestion, Save) needs the
        // raw lines/column layout again to re-derive a diff - stashed here
        // rather than re-parsed, since the file itself isn't kept around.
        importContextRef.current = {
          lines: importLines,
          columnIndexes,
          unchangedCount: unchanged,
          fileName: file.name,
        };
        setReviewLabel(importTarget ? describeTarget(importTarget) : null);
        reviewFileRef.current = file;
        setLinks({});
        setImportReview({
          matchedRows,
          unmatchedRows,
          unreadable,
          missingColumns: missingColumns.map((c) => c.label),
          skippedOtherSection,
          sheetProducts:
            split?.layout === "side-by-side" ? (split.products ?? []) : [],
        });
      } catch (err) {
        setMessage(
          err instanceof Error
            ? `Import failed: ${err.message}`
            : "Import failed",
        );
        setMessageVariant("error");
        setShowUndoImport(false);
      } finally {
        setBusy(false);
      }
    }

    /// The admin's confirmed "add new products and apply the order of the
    /// sheet": one server call, then the same file is read again against the
    /// updated product list so the new products match (the page reloads its
    /// rows when the server announces the change - see the effect below).
    async function handleSyncProducts() {
      const file = reviewFileRef.current;
      if (!syncPlan || !file) return;
      setSyncing(true);
      try {
        const result = await syncProducts(syncPlan.items);
        setConfirmSync(false);
        setImportReview(null);
        setMessage(
          `Product list updated: ${result.created} added, ${result.moved} changed, order applied. Reading the file again…`,
        );
        setMessageVariant("info");
        reimportRef.current = { file, signature: rowsSignature };
        onProductsChanged?.();
        // Nothing changed in the list: there is nothing to wait for.
        if (!result.created && !result.moved && !result.reordered) {
          reimportRef.current = null;
          void handleImportFile(file);
        }
      } catch (err) {
        setConfirmSync(false);
        setMessage(
          err instanceof Error
            ? `Could not update the product list: ${err.message}`
            : "Could not update the product list",
        );
        setMessageVariant("error");
      } finally {
        setSyncing(false);
      }
    }

    // Once the page rows reflect the synced product list, read the file again.
    useEffect(() => {
      const pending = reimportRef.current;
      if (!pending || pending.signature === rowsSignature) return;
      reimportRef.current = null;
      void handleImportFile(pending.file);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rowsSignature]);

    /// Moves one unmatched row onto the matched list using the destination the
    /// user picked from its fuzzy suggestion - re-running the same "only
    /// include changed values" diff against THAT product's current row (not
    /// the one the file's own text implied), same as a normal match. A row
    /// that turns out identical to the suggested product's current values is
    /// still removed from the unmatched list (the user resolved it) but never
    /// added to matched - same "nothing to change" treatment as any other
    /// unchanged row.
    function acceptSuggestion(rawLineIndex: number, product: Product) {
      const context = importContextRef.current;
      const line = context?.lines[rawLineIndex];
      if (!context || !line) return;

      const currentRow = rows.find((r) => r.product.id === product.id);
      const { changes, unreadable: bad } = diffImportLine(
        line,
        context.columnIndexes,
        product,
        currentRow?.entry ?? {},
      );

      setImportReview((prev) => {
        if (!prev) return prev;
        const unmatchedRows = prev.unmatchedRows.filter(
          (u) => u.rawLineIndex !== rawLineIndex,
        );
        const matchedRows = Object.keys(changes).length
          ? [
              ...prev.matchedRows,
              {
                productId: product.id,
                productName: product.name,
                category: product.category,
                changes,
                warning: validateImport?.(product.id, changes),
                fromBlank: hasBlankCell(line, context.columnIndexes),
              },
            ]
          : prev.matchedRows;
        return {
          ...prev,
          matchedRows,
          unmatchedRows,
          unreadable: [...prev.unreadable, ...bad],
        };
      });
    }

    /// The Review modal's own Save - this is the point the old inline import
    /// actually mutated anything, so it's also where the network progress bar
    /// now starts/advances/finishes (see handleImportFile, which no longer
    /// touches it at all - parsing is purely local and instant). Also the
    /// point that captures lastImportBatch: the old value for each changed
    /// cell - the figure staged before this import (getPendingValue, still the
    /// one from before the click), else the saved one from `rows` - a fresh
    /// recompute here, not a carry-over from MatchedImportRow (which only ever
    /// needed the new values) or the modal's own render (which never persists
    /// what it drew).
    async function handleConfirmImport() {
      if (!importReview || importReview.matchedRows.length === 0) return;
      setSavingImport(true);
      setOverlay({ label: "Importing…", percent: 0 });
      try {
        // Import History (Section: CSV import into Manual Count) - registered
        // up front so every row below can be tagged with it. Best-effort: a
        // batch that fails to register just means this import won't show up
        // in Import History (or be revertible from there), not that the
        // import itself should be blocked on it.
        let historyBatchId: number | undefined;
        if (importTarget) {
          try {
            const batch = await createImportBatch({
              location: importTarget.location,
              date: importTarget.date,
              shift: importTarget.shift,
              fileName: importContextRef.current?.fileName ?? "import.csv",
            });
            historyBatchId = batch.id;
          } catch {
            // See the comment above - proceed without one.
          }
        }

        const total = importReview.matchedRows.length;
        const batchEntries: ImportBatch["entries"] = {};
        for (let i = 0; i < importReview.matchedRows.length; i++) {
          const row = importReview.matchedRows[i];
          if (historyBatchId !== undefined)
            await onImportRow(row.productId, row.changes, historyBatchId);
          else await onImportRow(row.productId, row.changes);

          const priorRow = rows.find((r) => r.product.id === row.productId);
          const fields: ImportBatch["entries"][number] = {};
          for (const [key, newValue] of Object.entries(row.changes)) {
            const saved = priorRow?.entry[key] ?? "";
            fields[key] = {
              oldValue:
                getPendingValue(row.productId, key) ??
                (saved === "" ? "" : Number(saved)),
              newValue,
            };
          }
          batchEntries[row.productId] = fields;

          setOverlay({
            label: "Importing…",
            percent: Math.round(((i + 1) / total) * 100),
          });
        }

        if (historyBatchId !== undefined)
          void finalizeImportBatch(
            historyBatchId,
            importReview.matchedRows.length,
          );

        setLastImportBatch({
          fileName: importContextRef.current?.fileName ?? "import",
          importedAt: Date.now(),
          entries: batchEntries,
        });
        setShowUndoImport(true);

        const updated = importReview.matchedRows.length;
        const unchanged = importContextRef.current?.unchangedCount ?? 0;
        const stillUnmatched = importReview.unmatchedRows.length;
        const parts = [
          `Imported ${updated} row${updated === 1 ? "" : "s"}${reviewLabel ? ` into ${reviewLabel}` : ""}`,
        ];
        if (unchanged) parts.push(`${unchanged} unchanged`);
        if (stillUnmatched)
          parts.push(`${stillUnmatched} still unmatched after review`);
        setMessage(`${parts.join(", ")}.`);
        // Worth reading in full, not glancing past - stays up until dismissed
        // rather than auto-clearing while there's something unresolved (rows
        // that still didn't match anything even after the review modal).
        setMessageVariant(stillUnmatched ? "error" : "info");
        setImportReview(null);
      } catch (err) {
        setMessage(
          err instanceof Error
            ? `Import failed: ${err.message}`
            : "Import failed",
        );
        setMessageVariant("error");
        setShowUndoImport(false);
      } finally {
        setSavingImport(false);
        setOverlay(null);
      }
    }

    /// One-shot "Undo Import" (see lastImportBatch's own doc comment) - only
    /// reverts a cell that's still exactly what this import last staged for
    /// it (checked via getPendingValue), so a manual edit - or a second
    /// import - made to that cell afterward is left alone rather than
    /// silently overwritten. Reuses onImportRow one cell at a time, same as
    /// the import itself used, so a revert is indistinguishable from staging
    /// that old value by hand.
    async function handleUndoImport() {
      if (undoInFlightRef.current) return;
      const batch = lastImportBatch;
      if (!batch) return;
      undoInFlightRef.current = true;
      setShowUndoImport(false);
      setOverlay({ label: "Undoing import…", percent: 0 });
      try {
        const cells = Object.entries(batch.entries).flatMap(
          ([productIdStr, fields]) =>
            Object.entries(fields).map(([key, values]) => ({
              productId: Number(productIdStr),
              key,
              ...values,
            })),
        );

        let reverted = 0;
        let skipped = 0;
        for (let i = 0; i < cells.length; i++) {
          const cell = cells[i];
          if (getPendingValue(cell.productId, cell.key) === cell.newValue) {
            await onImportRow(cell.productId, { [cell.key]: cell.oldValue });
            reverted++;
          } else {
            skipped++;
          }
          setOverlay({
            label: "Undoing import…",
            percent: Math.round(((i + 1) / cells.length) * 100),
          });
        }

        setLastImportBatch(null);
        const parts = [
          `Reverted ${reverted} cell${reverted === 1 ? "" : "s"} from ${batch.fileName}`,
        ];
        if (skipped)
          parts.push(
            `${skipped} cell${skipped === 1 ? "" : "s"} skipped, already changed since`,
          );
        setMessage(`${parts.join(", ")}.`);
        setMessageVariant(skipped ? "error" : "info");
      } catch (err) {
        setMessage(
          err instanceof Error ? `Undo failed: ${err.message}` : "Undo failed",
        );
        setMessageVariant("error");
      } finally {
        undoInFlightRef.current = false;
        setOverlay(null);
      }
    }

    function openHistory() {
      setShowHistory(true);
      setHistoryError(null);
      setHistoryBatches(null);
      listImportBatches(importTarget?.location)
        .then(setHistoryBatches)
        .catch((err) =>
          setHistoryError(
            err instanceof Error
              ? err.message
              : "Failed to load import history",
          ),
        );
    }

    /// Deleting an entry reverts exactly the cells that import changed (unless
    /// something else has touched them since - see the server's
    /// revertImportBatch) and then removes it from the list. Whatever it
    /// reverted shows up via realtime, same as any other save - this never
    /// needs to tell a page to refresh itself directly.
    async function handleDeleteBatch(id: number) {
      setDeletingId(id);
      try {
        const result = await deleteImportBatch(id);
        setHistoryBatches((prev) => prev?.filter((b) => b.id !== id) ?? prev);
        setConfirmDeleteId(null);
        const parts = [
          `Reverted ${result.reverted} cell${result.reverted === 1 ? "" : "s"}`,
        ];
        if (result.skipped)
          parts.push(`${result.skipped} skipped - already changed since`);
        setMessage(`${parts.join(", ")}.`);
        setMessageVariant(result.skipped ? "error" : "info");
        setShowUndoImport(false);
      } catch (err) {
        setHistoryError(
          err instanceof Error ? err.message : "Failed to delete import",
        );
      } finally {
        setDeletingId(null);
      }
    }

    return (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          flexWrap: "wrap",
        }}
      >
        {/* The group and its buttons are plain elements: in compact mode (the
            toolbar's own tiers, index.css's .ae-toolbar--compact rules) they
            turn from one joined pill with text labels into individual icon
            buttons by a CSS class swap, which takes effect at once. */}
        <div
          className="ae-segment-group"
          aria-label="Export/Import"
          title="Export/Import"
        >
          {showExport && (
            <>
              <button
                type="button"
                className="ae-segment-btn"
                onClick={handleExport}
                disabled={disabled}
                title={asExcel ? "Export as Excel (.xls)" : "Export"}
              >
                <UploadIcon />
                <span className="ae-segment-label">
                  {asExcel ? "Export Excel" : "Export"}
                </span>
              </button>
              {showPdf && <div className="ae-segment-divider" />}
            </>
          )}
          {showPdf && (
            <button
              type="button"
              className="ae-segment-btn"
              onClick={() => void pdfAction.run(handlePdf)}
              disabled={disabled || pdfDisabled || pdfAction.busy}
              aria-busy={pdfAction.busy || undefined}
              title={
                pdfDisabled
                  ? "Save your changes first - PDF reflects only saved data"
                  : "Download as PDF"
              }
            >
              {pdfAction.busy ? <Spinner size="sm" /> : <PrinterIcon />}
              <span className="ae-segment-label">PDF</span>
            </button>
          )}
          {canImport && (
            <>
              {(showExport || showPdf) && (
                <div className="ae-segment-divider" />
              )}
              <button
                type="button"
                className="ae-segment-btn"
                onClick={() => {
                  if (importTarget) setTargetDraft({ ...importTarget });
                  else fileInputRef.current?.click();
                }}
                disabled={disabled || busy}
                title={busy ? "Importing…" : "Import"}
              >
                <DownloadIcon />
                <span className="ae-segment-label">
                  {busy ? "Importing…" : "Import"}
                </span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    if (disabled) {
                      pendingFileRef.current = file;
                      setMessage(
                        "Loading the selected sheet - the file will be read as soon as it is ready.",
                      );
                      setMessageVariant("info");
                    } else void handleImportFile(file);
                  }
                  e.target.value = "";
                }}
              />
            </>
          )}
        </div>
        {canImport && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={openHistory}
            disabled={disabled}
            aria-label="Import History"
            title="Import History"
            className="ae-tap-target ae-toolbar-icon-btn"
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <HistoryIcon />
            <span className="ae-toolbar-btn-label">Import history</span>
          </Button>
        )}
        <Toast
          message={message}
          onDismiss={() => {
            setMessage(null);
            setShowUndoImport(false);
          }}
          variant={messageVariant}
          duration={messageVariant === "error" ? null : 6000}
          action={
            showUndoImport && lastImportBatch
              ? { label: "Undo Import", onClick: () => void handleUndoImport() }
              : undefined
          }
        />
        {targetDraft && importTarget && (
          <Modal
            title="Import into which sheet?"
            onClose={() => setTargetDraft(null)}
            width={460}
          >
            <p
              style={{
                margin: "0 0 14px",
                fontSize: "calc(13px * var(--ae-fs, 1))",
                color: colors.subtleInk,
              }}
            >
              Pick the date, location and shift this file belongs to. Nothing is
              changed until you review the import and press Save.
            </p>
            <div style={{ display: "grid", gap: 12 }}>
              <label style={targetFieldStyle}>
                <span>Date</span>
                <DatePicker
                  aria-label="Import date"
                  value={targetDraft.date}
                  onChange={(date) =>
                    setTargetDraft((d) => (d ? { ...d, date } : d))
                  }
                  todayValue={importTodayValue ?? getCurrentShiftAndDate().date}
                />
              </label>
              <label style={targetFieldStyle}>
                <span>Location</span>
                <Dropdown
                  aria-label="Import location"
                  value={targetDraft.location}
                  onChange={(v) =>
                    setTargetDraft((d) =>
                      d ? { ...d, location: v as StockLocation } : d,
                    )
                  }
                  disabled={!importLocations || importLocations.length <= 1}
                  options={(importLocations && importLocations.length > 0
                    ? importLocations
                    : [importTarget.location]
                  ).map((l) => ({ value: l, label: l }))}
                />
              </label>
              <label style={{ ...targetFieldStyle, ...(isWholeDayMode() ? { display: "none" } : null) }}>
                <span>Shift</span>
                <ShiftFilter
                  value={targetDraft.shift}
                  onChange={(s) =>
                    s && setTargetDraft((d) => (d ? { ...d, shift: s } : d))
                  }
                />
              </label>
            </div>
            <ImportTargetBanner label={describeTarget(targetDraft)} />
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: 8,
                marginTop: 16,
              }}
            >
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setTargetDraft(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  const t = targetDraft;
                  setTargetDraft(null);
                  if (
                    t.date !== importTarget.date ||
                    t.shift !== importTarget.shift ||
                    t.location !== importTarget.location
                  )
                    onImportTargetChange?.(t);
                  // Still inside the click, so the browser allows the picker.
                  fileInputRef.current?.click();
                }}
                disabled={!targetDraft.date}
              >
                Choose file…
              </Button>
            </div>
          </Modal>
        )}
        {overlay && (
          <LoadingOverlay label={overlay.label} percent={overlay.percent} />
        )}
        {importReview && (
          <Modal
            title={
              reviewLabel ? `Review Import - ${reviewLabel}` : "Review Import"
            }
            onClose={() => setImportReview(null)}
            width={760}
          >
            {reviewLabel && <ImportTargetBanner label={reviewLabel} />}
            {importReview.matchedRows.some((r) => r.fromBlank) && (
              <div
                role="alert"
                style={{
                  margin: "0 0 12px",
                  padding: "10px 12px",
                  borderRadius: 4,
                  border: `0.5px solid ${colors.border}`,
                  fontSize: "calc(12.5px * var(--ae-fs, 1))",
                  color: colors.warningText,
                }}
              >
                <strong>
                  {importReview.matchedRows.filter((r) => r.fromBlank).length}{" "}
                  row(s) have no count in this file and will be saved as 0.
                </strong>{" "}
                If they were simply not counted, a 0 would start those products
                at zero stock. Check them before saving:{" "}
                {importReview.matchedRows
                  .filter((r) => r.fromBlank)
                  .slice(0, 6)
                  .map((r) => r.productName)
                  .join(", ")}
                {importReview.matchedRows.filter((r) => r.fromBlank).length > 6
                  ? ", …"
                  : ""}
                .
              </div>
            )}
            <PendingChangesPreview
              showTotal
              items={importReview.matchedRows.flatMap(
                (row): PendingChangeDetail[] =>
                  Object.entries(row.changes).map(([key, newValue]) => ({
                    productId: row.productId,
                    name: row.productName,
                    category: row.category,
                    label: columns.find((c) => c.key === key)?.label ?? key,
                    // Resolved the same way describePendingChanges resolves an
                    // old value - against the last-saved `rows`, never the
                    // (already-changed) values sitting in this review.
                    oldValue: Number(
                      rows.find((r) => r.product.id === row.productId)?.entry[
                        key
                      ] ?? 0,
                    ),
                    newValue,
                  })),
              )}
            />
            {importReview.unreadable.length > 0 && (
              <div
                role="alert"
                style={{
                  margin: "12px 0 0",
                  fontSize: "calc(12.5px * var(--ae-fs, 1))",
                  color: colors.warningText,
                }}
              >
                <strong>
                  Not read, left unchanged ({importReview.unreadable.length}):
                </strong>{" "}
                {importReview.unreadable
                  .slice(0, 6)
                  .map((c) => `${c.productName} (${c.label}: "${c.text}")`)
                  .join(", ")}
                {importReview.unreadable.length > 6 ? ", …" : ""}. A figure has
                to be a plain number, 0 or more.
              </div>
            )}
            {importReview.matchedRows.some((r) => r.warning) && (
              <div style={{ marginTop: 14 }}>
                {/* Advisory only (see validateImport's own doc comment) -
                  these rows are still staged and still counted in
                  "Save (N)" below; this is a heads-up before Save is
                  clicked, not a second gate. colors.warningText (not
                  colors.danger - reserved for an actual failure) so the
                  header doesn't read as more alarming than it is. */}
                <h4
                  style={{
                    margin: "0 0 6px",
                    fontSize: "calc(13px * var(--ae-fs, 1))",
                    color: colors.warningText,
                  }}
                >
                  ⚠ May fail to save
                </h4>
                <ul
                  style={{
                    margin: 0,
                    padding: "0 0 0 18px",
                    fontSize: "calc(12.5px * var(--ae-fs, 1))",
                    color: colors.subtleInk,
                  }}
                >
                  {importReview.matchedRows
                    .filter((r) => r.warning)
                    .map((r) => (
                      <li key={r.productId}>
                        <strong style={{ color: colors.ink }}>
                          {r.productName}
                        </strong>
                        : {r.warning}
                      </li>
                    ))}
                </ul>
              </div>
            )}
            {importReview.skippedOtherSection > 0 && (
              <p
                style={{
                  margin: "12px 0 0",
                  fontSize: "calc(12.5px * var(--ae-fs, 1))",
                  color: colors.subtleInk,
                }}
              >
                Combined Online + Offline file: read the{" "}
                {importTarget?.location} section only.{" "}
                {importReview.skippedOtherSection} row(s) from the other
                section were skipped - import again with the other location to
                read them.
              </p>
            )}
            {importReview.missingColumns.length > 0 && (
              <p
                style={{
                  margin: "12px 0 0",
                  fontSize: "calc(12.5px * var(--ae-fs, 1))",
                  color: colors.subtleInk,
                }}
              >
                Not found in this file, left unchanged:{" "}
                {importReview.missingColumns.join(", ")}.
              </p>
            )}
            {syncPlan && !syncPlan.inSync && (
              <div
                role="region"
                aria-label="Product list differs from this sheet"
                style={{
                  marginTop: 18,
                  padding: "12px 14px",
                  borderRadius: 4,
                  border: `0.5px solid ${colors.border}`,
                  fontSize: "calc(12.5px * var(--ae-fs, 1))",
                }}
              >
                <h4 style={{ margin: "0 0 6px", fontSize: "calc(13px * var(--ae-fs, 1))", color: colors.ink }}>
                  The product list differs from this sheet
                </h4>
                <p style={{ margin: "0 0 8px", color: colors.subtleInk }}>
                  {[
                    syncPlan.toCreate.length > 0 &&
                      `${syncPlan.toCreate.length} new product${syncPlan.toCreate.length === 1 ? "" : "s"} (added with no SKU, shown as a dash)`,
                    syncPlan.toRename.length > 0 &&
                      `${syncPlan.toRename.length} renamed to the sheet's spelling`,
                    syncPlan.toMove.length > 0 &&
                      `${syncPlan.toMove.length} under a different category`,
                    syncPlan.reordered > 0 &&
                      `${syncPlan.reordered} in a different order`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {(syncPlan.toCreate.length > 0 ||
                  syncPlan.toMove.length > 0 ||
                  syncPlan.toRename.length > 0) && (
                  <ul
                    style={{
                      margin: "0 0 10px",
                      paddingLeft: 18,
                      maxHeight: 130,
                      overflowY: "auto",
                      color: colors.ink,
                    }}
                  >
                    {syncPlan.toCreate.map((i) => (
                      <li key={`n-${i.key}`}>
                        <strong>New:</strong> {i.name}{" "}
                        <span style={{ color: colors.subtleInk }}>
                          in {i.category}
                        </span>
                        {canManageProducts &&
                          i.suggestions.map((sg) => (
                            <button
                              key={sg.id}
                              type="button"
                              className="ae-btn ae-btn-secondary ae-btn-sm"
                              style={{ marginLeft: 6 }}
                              title="Keep the SKU and history of the existing product and rename it to the spelling in this sheet"
                              onClick={() =>
                                setLinks((l) => ({ ...l, [i.key]: sg.id }))
                              }
                            >
                              Same as “{sg.name}” ({sg.category}
                              {sg.sku ? ` · ${sg.sku}` : ""})
                            </button>
                          ))}
                      </li>
                    ))}
                    {syncPlan.toRename.map((r) => (
                      <li key={`r-${r.key}`}>
                        <strong>Rename:</strong> {r.from} → {r.to}{" "}
                        <button
                          type="button"
                          className="ae-btn ae-btn-secondary ae-btn-sm"
                          style={{ marginLeft: 6 }}
                          onClick={() =>
                            setLinks(({ [r.key]: _drop, ...rest }) => rest)
                          }
                        >
                          Undo
                        </button>
                      </li>
                    ))}
                    {syncPlan.toMove.map((m) => (
                      <li key={`m-${m.name}-${m.to}`}>
                        <strong>Move:</strong> {m.name}{" "}
                        <span style={{ color: colors.subtleInk }}>
                          {m.from} → {m.to}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {canManageProducts ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setConfirmSync(true)}
                    disabled={savingImport || syncing}
                  >
                    Add new products and apply the order of the sheet
                  </Button>
                ) : (
                  <span style={{ color: colors.subtleInk }}>
                    Only a Supervisor/Admin can change the product list. Rows
                    for new products stay unmatched until then.
                  </span>
                )}
              </div>
            )}
            {importReview.unmatchedRows.length > 0 && (
              <div style={{ marginTop: 18 }}>
                <h4
                  style={{ margin: "0 0 6px", fontSize: "calc(13px * var(--ae-fs, 1))", color: colors.ink }}
                >
                  Unmatched ({importReview.unmatchedRows.length})
                </h4>
                <div
                  className="table-scroll"
                  style={{ maxHeight: 240, overflowY: "auto" }}
                >
                  {importReview.unmatchedRows.map((row) => (
                    <UnmatchedImportRowView
                      key={row.rawLineIndex}
                      row={row}
                      candidates={rows.map((r) => r.product)}
                      onAccept={acceptSuggestion}
                    />
                  ))}
                </div>
              </div>
            )}
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: 8,
                marginTop: 16,
              }}
            >
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setImportReview(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => void handleConfirmImport()}
                disabled={importReview.matchedRows.length === 0 || savingImport}
              >
                {savingImport
                  ? "Saving…"
                  : `Save (${importReview.matchedRows.length})`}
              </Button>
            </div>
          </Modal>
        )}
        {confirmSync && syncPlan && (
          <ConfirmDialog
            title="Update the product list?"
            confirmLabel="Update products"
            busy={syncing}
            onConfirm={() => void handleSyncProducts()}
            onCancel={() => setConfirmSync(false)}
          >
            This changes the shared product list for everyone:{" "}
            {syncPlan.toCreate.length} added (no SKU), {syncPlan.toMove.length}{" "}
            moved to another category, and every category and product put in
            the order of this sheet. Nothing is deleted, and the changes are
            recorded in the Change Log.
          </ConfirmDialog>
        )}
        {showHistory && (
          <Modal
            title="Import History"
            onClose={() => setShowHistory(false)}
            width={620}
          >
            {historyError && (
              <p
                style={{
                  margin: "0 0 12px",
                  fontSize: "calc(13px * var(--ae-fs, 1))",
                  color: colors.danger,
                }}
              >
                {historyError}
              </p>
            )}
            {!historyBatches && !historyError && (
              <p style={{ margin: 0, fontSize: "calc(13px * var(--ae-fs, 1))", color: colors.subtleInk }}>
                Loading…
              </p>
            )}
            {historyBatches && historyBatches.length === 0 && (
              <p style={{ margin: 0, fontSize: "calc(13px * var(--ae-fs, 1))", color: colors.subtleInk }}>
                No imports recorded yet.
              </p>
            )}
            {historyBatches && historyBatches.length > 0 && (
              <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 6 }}>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    downloadCsv(
                      `import-history-${localDateStamp()}.csv`,
                      importHistoryCsv(historyBatches),
                    )
                  }
                  title="Download this list as a CSV file"
                >
                  Download CSV
                </Button>
              </div>
            )}
            {historyBatches && historyBatches.length > 0 && (
              <div
                className="table-scroll"
                style={{ maxHeight: 420, overflowY: "auto" }}
              >
                {historyBatches.map((b) => (
                  <div
                    key={b.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      padding: "10px 0",
                      borderBottom: `0.5px solid ${colors.border}`,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: "calc(13px * var(--ae-fs, 1))",
                          fontWeight: 600,
                          color: colors.ink,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {b.fileName}
                      </div>
                      <div
                        style={{
                          fontSize: "calc(12px * var(--ae-fs, 1))",
                          color: colors.subtleInk,
                          marginTop: 2,
                        }}
                      >
                        {formatDateDisplay(b.entryDate.slice(0, 10))} ·{" "}
                        {shiftWithWord(b.shift)} · {b.location} ·{" "}
                        {b.rowCount} row
                        {b.rowCount === 1 ? "" : "s"}
                      </div>
                      <div
                        style={{
                          fontSize: "calc(12px * var(--ae-fs, 1))",
                          color: colors.subtleInk,
                          marginTop: 2,
                        }}
                      >
                        {b.importedBy?.name ?? "Unknown"} ·{" "}
                        {formatRelativeTime(b.importedAt)}
                      </div>
                    </div>
                    {confirmDeleteId === b.id ? (
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                          flexShrink: 0,
                        }}
                      >
                        <span style={{ fontSize: "calc(12px * var(--ae-fs, 1))", color: colors.subtleInk }}>
                          Revert this import?
                        </span>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => setConfirmDeleteId(null)}
                          disabled={deletingId === b.id}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => void handleDeleteBatch(b.id)}
                          disabled={deletingId === b.id}
                        >
                          {deletingId === b.id ? "Reverting…" : "Revert"}
                        </Button>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setConfirmDeleteId(b.id)}
                        aria-label={`Delete import ${b.fileName}`}
                        title="Delete - reverts the cells it changed"
                        style={{ flexShrink: 0 }}
                      >
                        <ClearIcon />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Modal>
        )}
      </div>
    );
  },
);
