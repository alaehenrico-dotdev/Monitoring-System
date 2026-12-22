import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { getDailyOut, type DailyOutEntry } from "../api/dailyOut";
import { recordReportHistory } from "../api/reportHistory";
import { useAuth } from "../context/AuthContext";
import { FlowLineChart } from "../components/FlowLineChart";
import { DateStepper } from "../components/DateStepper";
import { Dropdown } from "../components/Dropdown";
import { DownloadIcon, HistoryIcon } from "../components/icons";
import { FilterSlot } from "../components/FilterSlot";
import { PageHeader } from "../components/PageHeader";
import { PageToolbar } from "../components/PageToolbar";
import { BarsSkeleton } from "../components/Skeleton";
import { Toast } from "../components/Toast";
import { useRealtimeVersion } from "../context/RealtimeContext";
import { fullNumber } from "../utils/chartFormat";
import { downloadCsv } from "../utils/csv";
import { DAILY_OUT_SERIES, dailyOutCsv, dailyOutFlowPoints, dailyOutTotals } from "../utils/dailyOut";
import { formatDateLong } from "../utils/dateFormat";
import { getCurrentShiftAndDate } from "../utils/shift";
import { useReadOnlyPhone } from "../hooks/useReadOnlyPhone";
import { formatShortDay } from "../utils/dateFormat";

type View = "chart" | "table";

const DEFAULT_DAYS = 14;
const DAY_OPTIONS = [7, 14, 30];

/// "YYYY-MM-DD", `n` days before `date`, built from the parts so a timezone
/// behind UTC can't shift it.
function daysBefore(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const out = new Date(y, m - 1, d - n);
  return `${out.getFullYear()}-${String(out.getMonth() + 1).padStart(2, "0")}-${String(out.getDate()).padStart(2, "0")}`;
}

/// "2026-10-08" -> "Oct 8, 2026": short enough to stay on one line in a phone-width
/// table column (the page title already carries the long form).
function tableDate(date: string, phone = false): string {
  const [y, m, d] = date.split("-").map(Number);
  // A phone drops the year when it is this one.
  return formatShortDay(new Date(y, m - 1, d), !phone || y !== new Date().getFullYear());
}

// `== null`, not `=== null`: a figure the server did not send is "nothing recorded", never NaN.
const cell = (v: number | null | undefined) => (v == null ? "—" : fullNumber.format(v));

/**
 * Daily Out - how much stock left the company each day: what Online
 * fulfilled, what Offline delivered (less backloads), and the two together.
 * Read-only and built from the same entries as every other page, so it can
 * never disagree with them. A day nobody encoded is a gap, not a zero.
 */
export function DailyOutPage() {
  const today = getCurrentShiftAndDate().date;
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  // Opened from Daily Out History: restore that export's window and download it
  // again as soon as the figures have loaded.
  const downloadAfterLoad = useRef(searchParams.get("history") === "1");
  const fromHistory = searchParams.get("history") === "1";
  const historyTo = searchParams.get("to");
  const historyDays = Number(searchParams.get("days"));
  // The selected date is the last day shown; the window runs back from it.
  const [to, setTo] = useState(fromHistory && historyTo ? historyTo : today);
  const [days, setDays] = useState(
    fromHistory && historyDays >= 1 && historyDays <= 366 ? historyDays : DEFAULT_DAYS,
  );
  const [view, setView] = useState<View>("table");
  const from = daysBefore(to, days - 1);
  const [rows, setRows] = useState<DailyOutEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const realtimeVersion = useRealtimeVersion();

  useEffect(() => {
    // Also re-runs on every realtime tick so today's bar follows the entry
    // grids. A refetch keeps the old chart on screen; only changing the date or
    // window (see changeWindow) goes back to the skeleton.
    let cancelled = false;
    getDailyOut(from, to)
      .then((data) => {
        if (cancelled) return;
        setRows(data);
        setError(null);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setRows((cur) => cur ?? []);
        setError(e instanceof Error ? e.message : "Failed to load Daily Out");
      });
    return () => {
      cancelled = true;
    };
  }, [from, to, realtimeVersion]);

  const points = useMemo(() => (rows ? dailyOutFlowPoints(rows, today) : null), [rows, today]);
  const totals = useMemo(() => (rows ? dailyOutTotals(rows) : null), [rows]);

  // Listed in Daily Out History once actually exported, not merely viewed. An
  // export that came from the history itself is already listed. Best effort: a
  // failed history write never surfaces as an export failure.
  function exportCsv() {
    if (!rows) return;
    downloadCsv(`daily-out-${from}-to-${to}.csv`, dailyOutCsv(rows));
    if (fromHistory) return;
    recordReportHistory({
      type: "Daily Out",
      scope: `${from} to ${to}`,
      route: `/daily-out?history=1&to=${to}&days=${days}`,
      section: "all",
    }).catch(() => {});
  }

  useEffect(() => {
    if (!rows || !downloadAfterLoad.current) return;
    downloadAfterLoad.current = false;
    downloadCsv(`daily-out-${from}-to-${to}.csv`, dailyOutCsv(rows));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  // Back to the skeleton only for a real change: the effect above does not fetch
  // again for the same window, so clearing the rows then would leave it there.
  function changeWindow(next: { to?: string; days?: number }) {
    const nextTo = next.to ?? to;
    const nextDays = next.days ?? days;
    if (nextTo === to && nextDays === days) return;
    setRows(null);
    setTo(nextTo);
    setDays(nextDays);
  }

  return (
    <div>
      <PageHeader
        title={`Daily Out - ${formatDateLong(to)}`}
        subtitle={`The last ${days} days to this date: stock leaving the company each day - Online fulfilled, Offline delivered, and both combined.`}
      >
        <PageToolbar
          label="Daily Out"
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
                      disabledReason: rows && rows.length > 0 ? undefined : "Nothing to export yet",
                      onSelect: exportCsv,
                    },
                  ],
                },
              ],
            },
          ]}
          filters={
            <>
              <FilterSlot active={days !== DEFAULT_DAYS} label="Days shown">
                <Dropdown
                  className="ae-fit"
                  aria-label="Days shown"
                  value={String(days)}
                  onChange={(v) => changeWindow({ days: Number(v) })}
                  options={DAY_OPTIONS.map((n) => ({ value: String(n), label: `Last ${n} days` }))}
                />
              </FilterSlot>
              <DateStepper
                value={to}
                onChange={(d) => changeWindow({ to: d })}
                todayValue={today}
              />
            </>
          }
          actions={
            user?.role === "SUPERVISOR_ADMIN" && (
              <Link
                to="/daily-out-history"
                className="ae-mb-btn"
                style={{ textDecoration: "none" }}
              >
                <HistoryIcon /> <span>Daily History</span>
              </Link>
            )
          }
        />
      </PageHeader>

      <Toast message={error} onDismiss={() => setError(null)} variant="error" duration={null} />

      <div className="ae-dash-card">
        <h3 className="ae-dash-heading ae-mm-heading">
          Out per day
          <span className="ae-mm-view" role="group" aria-label="Chart view">
            {(["table", "chart"] as const).map((v) => (
              <button
                key={v}
                type="button"
                className="ae-mm-view-btn"
                aria-pressed={view === v}
                onClick={() => setView(v)}
              >
                {v === "chart" ? "Chart" : "Table"}
              </button>
            ))}
          </span>
        </h3>
        {!rows || !points || !totals ? (
          <BarsSkeleton count={Math.min(days, 14)} chartHeight={240} label="Loading Daily Out…" />
        ) : (
          <div className="ae-mm-body">
            {view === "chart" ? (
              <FlowLineChart points={points} series={DAILY_OUT_SERIES} zeroFill />
            ) : (
              <DailyOutTable rows={rows} totals={totals} />
            )}
            <ul className="ae-mm-notelist">
                {totals.days === 0 ? (
                  <li>Nothing was recorded in this period.</li>
                ) : (
                  <>
                    <li>{totals.days} {totals.days === 1 ? "day" : "days"} with entries</li>
                    <li>
                      Online {fullNumber.format(totals.onlineOut)} · Offline {fullNumber.format(totals.offlineOut)} · Combined{" "}
                      {fullNumber.format(totals.totalOut)}
                    </li>
                  </>
                )}
                <li>Offline = deliveries less backloads</li>
                <li>RTS is information only (not taken off Online)</li>
                <li>Online ↔ Offline transfers are not counted</li>
                {view === "chart" && totals.days > 0 && <li>Days without entries are drawn at 0</li>}
              </ul>
          </div>
        )}
      </div>
    </div>
  );
}

function DailyOutTable({
  rows,
  totals,
}: {
  rows: DailyOutEntry[];
  totals: ReturnType<typeof dailyOutTotals>;
}) {
  const phone = useReadOnlyPhone();
  return (
    <div className="ae-mm-tablewrap">
      <table className="ae-table ae-table--center-head ae-table--compact ae-table--grouped-head">
        <thead>
          {/* The card is titled "Out per day", so the columns need not repeat "out". Online and
              Offline each get a second figure beside their Out: Online > RTS, Offline > Backloads.
              Only the Offline Out is net of its sub-column (backloads); RTS is information. */}
          <tr>
            <th rowSpan={2}>Date</th>
            <th colSpan={2} className="ae-mm-group">
              Online
            </th>
            <th colSpan={2} className="ae-mm-group ae-mm-subgroup-start">
              Offline
            </th>
            <th rowSpan={2} className="ae-mm-subgroup-start">
              Combined
            </th>
          </tr>
          <tr>
            <th title="Online Fulfillment (Out)">Fulfillment</th>
            <th title="Returned to stock. Shown for information; not netted off Online out.">RTS</th>
            <th className="ae-mm-subgroup-start" title="Delivery (Out) less Backloads">
              Out
            </th>
            <th title="Same-day returns, already netted off Offline out">Backloads</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => (
            <tr key={e.date}>
              <td className="ae-mm-datecell">{tableDate(e.date, phone)}</td>
              <td>{cell(e.onlineOut)}</td>
              <td>{cell(e.onlineRts)}</td>
              <td className="ae-mm-subgroup-start">{cell(e.offlineOut)}</td>
              <td>{cell(e.offlineBackloads)}</td>
              <td className="ae-mm-subgroup-start">{cell(e.totalOut)}</td>
            </tr>
          ))}
          <tr className="ae-row-grand">
            <td>Total</td>
            <td>{fullNumber.format(totals.onlineOut)}</td>
            <td>{fullNumber.format(totals.onlineRts)}</td>
            <td className="ae-mm-subgroup-start">{fullNumber.format(totals.offlineOut)}</td>
            <td>{fullNumber.format(totals.offlineBackloads)}</td>
            <td className="ae-mm-subgroup-start">{fullNumber.format(totals.totalOut)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
