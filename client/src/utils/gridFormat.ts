/// Shared number rendering for the stock grids (StockGrid, TotalStocksTable).
///
/// A fresh shift opens with almost every cell at zero, so printing "0" in all
/// of them buries the handful of figures that actually carry information.
/// Zero is drawn as a dimmed en dash instead, which keeps the column aligned
/// while letting real values stand out. Null/undefined renders the same way:
/// to an encoder there is no useful difference between "nothing entered" and
/// "entered as nothing".
export const ZERO_DASH = "–";

export interface FormattedNumber {
  text: string;
  /// True when this rendered as the dash, so the caller can dim it.
  isZero: boolean;
}

export function formatGridNumber(value: unknown): FormattedNumber {
  if (value === null || value === undefined || value === "") {
    return { text: ZERO_DASH, isZero: true };
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return { text: ZERO_DASH, isZero: true };
  return { text: n.toLocaleString(), isZero: false };
}

/// One row's share of its column total, for the "% of total" column. A zero
/// total would make every row read "0.0%", which says nothing, so that
/// renders as the dash instead.
export function formatPercentOfTotal(value: number, total: number): string {
  if (!total || !Number.isFinite(total)) return ZERO_DASH;
  const pct = (value / total) * 100;
  if (!Number.isFinite(pct) || pct === 0) return ZERO_DASH;
  return `${pct.toFixed(1)}%`;
}

/// Rejects anything that isn't a non-negative number. A TYPED figure (an In,
/// Out, Production... amount) is a count of physical product: negative is never
/// a real reading, and the server's own schema (z.number().min(0)) would reject
/// it on save anyway, so it is caught at the keystroke instead of after a round
/// trip. This is about what is typed, NOT the resulting balance: Remaining Stock
/// may legitimately come out below zero (saved and flagged, see isNegativeStock
/// on the server). The one typed figure that may be negative is a CSV-imported
/// opening stock.
export function isValidStockValue(raw: string): boolean {
  if (raw.trim() === "") return true; // empty is "clear the cell", committed as 0
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0;
}

/// Evaluates a typed arithmetic expression (+ - * / and parentheses) without
/// eval. Returns NaN for anything that isn't a well-formed expression.
function evalArithmetic(src: string): number {
  const tokens = src.replace(/\s+/g, "").match(/\d*\.?\d+|[-+*/()]|./g) ?? [];
  let i = 0;
  const fail = () => {
    throw new Error("bad expression");
  };
  function primary(): number {
    const t = tokens[i++];
    if (t === undefined) return fail() as never;
    if (t === "(") {
      const v = sum();
      if (tokens[i++] !== ")") fail();
      return v;
    }
    if (t === "-") return -primary();
    if (t === "+") return primary();
    const n = Number(t);
    if (!/^\d*\.?\d+$/.test(t) || !Number.isFinite(n)) fail();
    return n;
  }
  function product(): number {
    let v = primary();
    while (tokens[i] === "*" || tokens[i] === "/") {
      const op = tokens[i++];
      const r = primary();
      v = op === "*" ? v * r : v / r;
    }
    return v;
  }
  function sum(): number {
    let v = product();
    while (tokens[i] === "+" || tokens[i] === "-") {
      const op = tokens[i++];
      const r = product();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  }
  try {
    const v = sum();
    return i === tokens.length ? v : NaN;
  } catch {
    return NaN;
  }
}

/// Excel-style cell entry. A plain number is taken as is; "4+2" is calculated
/// (= 6); and an entry that STARTS with "+" is added onto what the cell already
/// holds ("+2" in a cell showing 4 gives 6). A leading "=" is accepted too.
/// Returns null when the entry isn't valid stock input (not a number, or a
/// negative result). Empty means "clear the cell", i.e. 0.
export function resolveCellInput(raw: string, current: number): number | null {
  let text = raw.trim();
  if (text === "") return 0;
  if (text.startsWith("=")) text = text.slice(1);
  if (text.startsWith("+")) text = `${Number.isFinite(current) ? current : 0}${text}`;
  const n = evalArithmetic(text);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1e6) / 1e6;
}

/// How far a staged value may move from its last-saved value before the grid
/// flags it as suspicious. Deliberately generous - this warns, never blocks,
/// and a real restock or a full day's fulfilment can legitimately be large.
/// A jump only counts when the saved figure was itself meaningful; going from
/// 0 to 500 on a fresh cell is ordinary first entry, not an anomaly.
const JUMP_FACTOR = 10;
const JUMP_FLOOR = 100;

export function isUnusualJump(nextValue: number, savedValue: number): boolean {
  if (!Number.isFinite(nextValue) || !Number.isFinite(savedValue)) return false;
  if (savedValue <= 0) return false;
  const delta = Math.abs(nextValue - savedValue);
  return delta >= JUMP_FLOOR && delta >= savedValue * JUMP_FACTOR;
}

/// Sum of stock figures, rounded to 2dp like every figure the server stores
/// (Decimal(14,2)): a plain float sum can leave noise like 0.30000000000000004
/// or a tiny negative that a "-0" would then be printed for.
export function sumRounded(values: number[]): number {
  const total = values.reduce((a, b) => a + b, 0);
  return Math.round((total + Number.EPSILON) * 100) / 100 + 0;
}
