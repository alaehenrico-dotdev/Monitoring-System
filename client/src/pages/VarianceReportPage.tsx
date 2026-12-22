import { useBusyAction } from "../hooks/useBusyAction";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import { getVarianceReport } from "../api/manualCounts";
import { TextInput } from "../components/ui";
import { DatePicker } from "../components/DatePicker";
import { PageToolbar } from "../components/PageToolbar";
import { PageHeader } from "../components/PageHeader";
import { Toast } from "../components/Toast";
import { colors } from "../theme";
import { Link, useSearchParams } from "react-router-dom";
import { recordReportHistory } from "../api/reportHistory";
import { HistoryIcon, PlayIcon, PrinterIcon } from "../components/icons";
import { AlertDialog, UnsavedWorkDialog } from "../components/AlertDialog";
import { findUnsavedWork, type UnsavedWorkItem } from "../utils/unsavedWork";
import { RowGlowScroll } from "../components/RowGlowScroll";
import { downloadTablePdf } from "../utils/tablePdf";
import { getCurrentShiftAndDate } from "../utils/shift";
import { useTopProgress } from "../hooks/useTopProgress";
import { useRealtimeVersion } from "../context/RealtimeContext";
import {
  filterNotes,
  flatSection,
  pdfFileName,
  type PdfCell,
  type PdfColumn,
} from "../utils/pdfTables";

interface VarianceRow {
  id: number;
  entryDate: string;
  location: string;
  systemRemainingStock: string;
  manualCount: string;
  variance: string;
  product: { id: number; sku: string | null; name: string; category: string };
  countedBy: { name: string } | null;
  remarks?: string | null;
}

// Same columns, in the same order, as the on-screen table below.
const VARIANCE_PDF_COLUMNS: PdfColumn[] = [
  { header: "Date" },
  { header: "Location" },
  { header: "Category" },
  { header: "SKU" },
  { header: "Product" },
  { header: "System", align: "right" },
  { header: "Manual Count", align: "right" },
  { header: "Variance", align: "right" },
  { header: "Counted By" },
  { header: "Remarks" },
];

// Built from local date parts (never `.toISOString()`, which reads the UTC
// calendar date - a different, earlier day than the local one for roughly
// the first 8 hours of every local day in this app's own Asia/Manila
// timezone) - same reasoning as utils/dateFormat.ts and utils/shift.ts's
// getCurrentShiftAndDate.
export function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/// Section 4.8 - all flagged variances for ONE day (the selected date, not a
/// range), filterable by category. Older report-history links that carry a
/// startDate/endDate range open on that range's end date.
export function VarianceReportPage() {
  const progress = useTopProgress();
  const [searchParams] = useSearchParams();
  const [date, setDate] = useState(
    searchParams.get("date") ?? searchParams.get("endDate") ?? getCurrentShiftAndDate().date,
  );
  const [category, setCategory] = useState(searchParams.get("category") ?? "");
  const [rows, setRows] = useState<VarianceRow[] | null>(null);
  const [countDismissedFor, setCountDismissedFor] = useState<
    VarianceRow[] | null
  >(null);
  const requestId = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const printAfterLoad = useRef(searchParams.get("history") === "1");
  // Alert dialogs shown instead of generating: unsaved entry/count edits
  // on that date, or a date with nothing to report on.
  const [unsavedWork, setUnsavedWork] = useState<UnsavedWorkItem[] | null>(
    null,
  );
  const [emptyMessage, setEmptyMessage] = useState<string | null>(null);
  const realtimeVersion = useRealtimeVersion();

  function changeDate(nextDate: string) {
    if (nextDate === date) return;
    requestId.current++;
    setRows(null);
    setError(null);
    setEmptyMessage(null);
    setDate(nextDate);
  }

  function changeCategory(nextCategory: string) {
    if (nextCategory === category) return;
    requestId.current++;
    setRows(null);
    setError(null);
    setEmptyMessage(null);
    setCategory(nextCategory);
  }

  useEffect(() => {
    if (searchParams.get("history") === "1") void runReport();
    // History links intentionally generate the selected report once on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep an already-generated report live - same guarded re-run as
  // DailyReportPage, only while a report is already on screen.
  useEffect(() => {
    if (rows) void runReport(undefined, { auto: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [realtimeVersion]);

  // Opened from the report history: build the PDF as soon as the report has
  // loaded (there's no DOM to wait for - the PDF is built from the data).
  useEffect(() => {
    if (!rows || !printAfterLoad.current) return;
    printAfterLoad.current = false;
    void handlePdf();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  // `auto` is a realtime refresh of a report already on screen - it must not
  // add another history entry every time someone else saves. Nobody asked for
  // it, so it also never opens a dialog, shows an error or takes the report
  // away: if it cannot run, the figures on screen stay until the next one.
  async function runReport(e?: FormEvent, { auto = false } = {}) {
    e?.preventDefault();
    if (!auto) setError(null);
    const requestedDate = date;

    // Variance is Manual Count - System, and both sides come from saved data -
    // staged edits on this date would be silently left out of it.
    const unsaved = findUnsavedWork({
      from: requestedDate,
      to: requestedDate,
    });
    if (unsaved.length > 0) {
      if (!auto) setUnsavedWork(unsaved);
      return;
    }

    const id = ++requestId.current;
    if (!auto) setRows(null);
    try {
      // Daily report: the same day on both ends of the server's range query.
      const data = (await getVarianceReport({
        startDate: requestedDate,
        endDate: requestedDate,
        category: category || undefined,
      })) as VarianceRow[];
      if (id !== requestId.current) return;
      const outOfRange = data.some(
        (row) => row.entryDate.slice(0, 10) !== requestedDate,
      );
      if (outOfRange) {
        throw new Error(
          "The server returned a variance for a different date than the one selected.",
        );
      }
      // Running the report is what goes in the history - including a date with
      // no variances (that is itself a result worth keeping) - not only a
      // successful PDF download. Skipped when opened from the history (its
      // entry already exists) and for realtime refreshes.
      if (!auto && searchParams.get("history") !== "1") {
        const params = new URLSearchParams({ history: "1", date: requestedDate });
        if (category) params.set("category", category);
        recordReportHistory({
          type: "Variance Report",
          scope: requestedDate,
          route: `/variance-report?${params}`,
        }).catch(() => {});
      }
      if (data.length === 0 && !auto) {
        setEmptyMessage("No variances found for this date.");
        return;
      }
      setRows(data);
    } catch (err) {
      if (id !== requestId.current || auto) return;
      setError(err instanceof Error ? err.message : "Failed to load report");
    }
  }

  // Built from the rows by utils/tablePdf.ts (fixed page format, columns
  // fitted to the page) instead of window.print().
  const pdfAction = useBusyAction();
  const runAction = useBusyAction();

  async function handlePdf() {
    if (!rows) return;
    const pdfName = pdfFileName("variance-report", date, category);
    try {
      await progress.track(() =>
        downloadTablePdf({
          filename: pdfName,
          title: "Variance Report",
          subtitle: date,
          notes: [
            ...filterNotes({ category }),
            `${rows.length} flagged variance(s) found.`,
          ],
          sections: [
            flatSection(
              VARIANCE_PDF_COLUMNS,
              rows.map((r): PdfCell[] => [
                r.entryDate.slice(0, 10),
                r.location,
                r.product.category,
                r.product.sku ?? "\u2014",
                r.product.name,
                r.systemRemainingStock,
                r.manualCount,
                {
                  text: r.variance,
                  bold: true,
                  tone: Number(r.variance) < 0 ? "danger" : "warning",
                },
                r.countedBy?.name ?? "\u2014",
                r.remarks?.trim() ? r.remarks : "\u2014",
              ]),
              { emptyMessage: "No flagged variances on this date." },
            ),
          ],
        }),
      );
    } catch (err) {
      setError(
        err instanceof Error ? `PDF failed: ${err.message}` : "PDF failed",
      );
    }
  }

  return (
    <div>
      <PageHeader
        title="Variance Report"
        subtitle="Compare recorded stock with manual counts."
      >
        <PageToolbar
          label="Variance report"
          menus={[
            {
              id: "export",
              label: "Export",
              sections: [
                {
                  items: [
                    {
                      id: "pdf",
                      label: "Download PDF",
                      icon: <PrinterIcon />,
                      disabledReason: !rows
                        ? "Run the report first"
                        : pdfAction.busy
                          ? "Preparing the PDF…"
                          : undefined,
                      onSelect: () => void pdfAction.run(handlePdf),
                    },
                  ],
                },
              ],
            },
          ]}
          filters={
            <form
              className="ae-mb-form"
              onSubmit={(e) => void runAction.run(() => runReport(e))}
            >
              <TextInput
                aria-label="Category (optional)"
                value={category}
                onChange={(e) => changeCategory(e.target.value)}
                placeholder="e.g. Premium (Liter)"
                style={{ maxWidth: 200 }}
              />
              <DatePicker
                aria-label="Date"
                value={date}
                onChange={changeDate}
                style={{ maxWidth: 160 }}
              />
              <button
                type="submit"
                className="ae-mb-btn ae-mb-btn--primary"
                aria-disabled={runAction.busy || undefined}
                title={runAction.busy ? "Running…" : "Run the report for this date"}
              >
                <PlayIcon /> <span>{runAction.busy ? "Running…" : "Run report"}</span>
              </button>
            </form>
          }
          actions={
            <>
              <Link
                to="/variance-ledger"
                className="ae-mb-btn"
                style={{ textDecoration: "none" }}
                title="Which SKUs keep coming up off, by how much and who was counting"
              >
                <HistoryIcon /> <span>Ledger</span>
              </Link>
              <Link
                to="/variance-report-history"
                className="ae-mb-btn"
                style={{ textDecoration: "none" }}
              >
                <HistoryIcon /> <span>Variance History</span>
              </Link>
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
      <Toast
        id="variance-count"
        message={
          rows && countDismissedFor !== rows
            ? `${rows.length} flagged variance(s) found.`
            : null
        }
        onDismiss={() => setCountDismissedFor(rows)}
        duration={5000}
      />

      {rows && (
        <>
          <RowGlowScroll>
            <table
              className="ae-table ae-table--center-head"
              style={{ minWidth: 640 }}
            >
              <thead>
                <tr>
                  {[
                    "Date",
                    "Location",
                    "Category",
                    "SKU",
                    "Product",
                    "System",
                    "Manual Count",
                    "Variance",
                    "Counted By",
                    "Remarks",
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {r.entryDate.slice(0, 10)}
                    </td>
                    <td>{r.location}</td>
                    <td
                      style={{
                        textAlign: "left",
                        whiteSpace: "nowrap",
                        color: colors.ink,
                      }}
                    >
                      {r.product.category}
                    </td>
                    <td
                      style={{
                        textAlign: "left",
                        whiteSpace: "nowrap",
                        color: colors.yellow,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {r.product.sku ?? "—"}
                    </td>
                    <td style={nameCellStyle}>{r.product.name}</td>
                    <td>{r.systemRemainingStock}</td>
                    <td>{r.manualCount}</td>
                    <td
                      style={{
                        fontWeight: 700,
                        color:
                          Number(r.variance) < 0
                            ? colors.danger
                            : colors.warningText,
                      }}
                    >
                      {r.variance}
                    </td>
                    <td>{r.countedBy?.name ?? "—"}</td>
                    <td
                      style={{
                        textAlign: "left",
                        color: r.remarks ? colors.ink : colors.subtleInk,
                      }}
                    >
                      {r.remarks?.trim() ? r.remarks : "No reason recorded"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </RowGlowScroll>
        </>
      )}

      {unsavedWork && (
        <UnsavedWorkDialog
          items={unsavedWork}
          onClose={() => setUnsavedWork(null)}
        />
      )}
      {emptyMessage && (
        <AlertDialog
          title="No report to generate"
          onClose={() => setEmptyMessage(null)}
        >
          {emptyMessage}
        </AlertDialog>
      )}
    </div>
  );
}

const nameCellStyle: CSSProperties = {
  textAlign: "left",
  whiteSpace: "nowrap",
  color: colors.ink,
};
