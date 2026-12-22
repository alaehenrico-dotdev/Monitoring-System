import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { isPhoneView } from "../hooks/useReadOnlyPhone";

interface RingRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

/// The rect already drawn, if `next` is the same one, so measuring a row that has not moved never re-renders.
function keepIfSame(prev: RingRect | null, next: RingRect | null): RingRect | null {
  if (!prev || !next) return next;
  return prev.top === next.top && prev.left === next.left && prev.width === next.width && prev.height === next.height
    ? prev
    : next;
}

/**
 * Drop-in replacement for the plain `<div className="ae-table-scroll
 * table-scroll">` wrapper used by every data grid (StockGrid,
 * TotalStocksTable, ManualCountPage, ChangeLogPage, VarianceReportPage,
 * ProductsAdminPage) - marks the row and the column last clicked or focused.
 *
 * A <tr> has no single paintable box to draw on - it's a row of separate <td>
 * boxes - so rather than trying to fake it per-cell, this component measures
 * the row's (and column's) actual rect and renders a div sized/positioned to
 * match (.ae-row-focus / .ae-col-focus).
 */
export function RowGlowScroll({
  children,
  className = "",
  focusStorageKey,
}: {
  children: ReactNode;
  className?: string;
  /**
   * Persists which row is click-focused (see `focusRing` below) to
   * sessionStorage, keyed by this string, and restores it on mount - so the
   * row someone was just editing is still marked when they navigate to a
   * different page and back, not just while the pointer stays put. Read off
   * each row's own `data-row-id` attribute (StockGrid sets this to the
   * product id), so the caller controls what actually counts as "the same
   * row" - typically scoped per date/shift, since row identity only means
   * anything against one specific loaded grid. Omit for a table with no
   * `data-row-id`s (or nothing worth restoring, e.g. a read-only report) to
   * get the old, session-only-in-memory behavior.
   */
  focusStorageKey?: string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  // The row last clicked - a persistent outline, so a row someone just clicked
  // into stays visibly marked after the pointer moves away, e.g. to reach for
  // the keyboard.
  const focusedRowRef = useRef<Element | null>(null);
  const [focusRing, setFocusRing] = useState<RingRect | null>(null);
  const focusedCellRef = useRef<Element | null>(null);
  const [colRing, setColRing] = useState<RingRect | null>(null);

  // Content-coordinate space (this container's own scroll position baked
  // in), not viewport coordinates - that's what lets a ring live as a normal
  // absolutely-positioned child of this (position: relative, overflow: auto -
  // see .ae-table-scroll in index.css) container and scroll together with
  // the table for free, the same way any other in-flow content would,
  // rather than needing its own scroll listener to stay lined up.
  const rectFrom = useCallback((rowRect: DOMRect | null): RingRect | null => {
    const scrollEl = scrollRef.current;
    if (!scrollEl || !rowRect) return null;
    const scrollRect = scrollEl.getBoundingClientRect();
    // ZoomControl.tsx applies CSS `zoom` to an ancestor of this container
    // (.ae-grid-fill), not to this container itself. getBoundingClientRect()
    // reports real on-screen pixels, already multiplied by that ancestor
    // zoom - but scrollEl.scrollTop/scrollLeft, and any inline top/left/width
    // we set below, stay in scrollEl's own zoom-unaware local pixel space
    // (they get multiplied by the zoom again once rendered). Mixing the two
    // unconverted is what let the ring/spotlight drift off the hovered row
    // at any zoom other than 100%. offsetWidth stays in that same local
    // space regardless of ancestor zoom, so comparing it against the
    // on-screen width gives the effective cumulative zoom factor to divide
    // the screen-pixel deltas by before they're used as local values.
    const zoomFactor = scrollEl.offsetWidth
      ? scrollRect.width / scrollEl.offsetWidth
      : 1;
    return {
      // Absolute children are positioned from the container's padding box,
      // i.e. inside its border - so the border width (clientTop/clientLeft)
      // comes off. Without it the ring/spotlight sat 1px too far right,
      // stuck out past the table's right edge and made a horizontal
      // scrollbar appear on a table that already fits.
      top:
        (rowRect.top - scrollRect.top) / zoomFactor -
        scrollEl.clientTop +
        scrollEl.scrollTop,
      left:
        (rowRect.left - scrollRect.left) / zoomFactor -
        scrollEl.clientLeft +
        scrollEl.scrollLeft,
      width: rowRect.width / zoomFactor,
      height: rowRect.height / zoomFactor,
    };
  }, []);

  const rectOf = useCallback(
    (row: Element | null): RingRect | null =>
      row ? rectFrom(row.getBoundingClientRect()) : null,
    [rectFrom],
  );

  // The selected column: the clicked/focused cell's own horizontal extent,
  // stretched over the full height of its table. Cells that span columns
  // (category bars, subtotal labels) don't belong to one column, so they
  // select none.
  const colRectOf = useCallback(
    (cell: Element | null): RingRect | null => {
      if (!cell || (cell as HTMLTableCellElement).colSpan > 1) return null;
      const table = cell.closest("table");
      if (!table) return null;
      const c = cell.getBoundingClientRect();
      const t = table.getBoundingClientRect();
      return rectFrom(new DOMRect(c.left, t.top, c.width, t.height));
    },
    [rectFrom],
  );

  // Measures the pinned row and column again. The row can be detached (e.g. a
  // filter/search narrowed the table out from under it) - drop the outline
  // rather than leave it pinned to a stale, invisible element.
  const remeasure = useCallback(() => {
    const row = focusedRowRef.current;
    const cell = focusedCellRef.current;
    const nextRow = row?.isConnected ? rectOf(row) : null;
    const nextCol = cell?.isConnected ? colRectOf(cell) : null;
    setFocusRing((prev) => keepIfSame(prev, nextRow));
    setColRing((prev) => keepIfSame(prev, nextCol));
  }, [rectOf, colRectOf]);

  // Pins a persistent highlight on `row` (see focusRing above) - re-pinning
  // the same row (a different cell, to edit the next field) is a no-op
  // rather than re-measuring/re-persisting on every keystroke, since during
  // active encoding this fires on every cell focused, not just once. Passing
  // `null` (clicking the scroll container's own background, outside any
  // row) clears it.
  function pinRow(row: Element | null) {
    if (isPhoneView()) return;
    if (row === focusedRowRef.current) return;
    focusedRowRef.current = row;
    setFocusRing(rectOf(row));

    if (!focusStorageKey) return;
    try {
      const rowId = row?.getAttribute("data-row-id");
      if (rowId) sessionStorage.setItem(focusStorageKey, rowId);
      else sessionStorage.removeItem(focusStorageKey);
    } catch {
      // Best effort - a private window or blocked site data just means the
      // highlight doesn't survive navigation, not that clicking breaks.
    }
  }

  function pinCell(target: Element) {
    if (isPhoneView()) return;
    const cell = target.closest("tbody td");
    if (!cell || cell === focusedCellRef.current) return;
    focusedCellRef.current = cell;
    setColRing(colRectOf(cell));
  }

  function handleClick(e: ReactMouseEvent<HTMLDivElement>) {
    const row = (e.target as Element).closest("tbody tr");
    pinRow(row);
    pinCell(e.target as Element);
  }

  // Keyboard-driven cell navigation (StockGrid's handleKeyDown moves focus
  // with a direct `.focus()` call via document.querySelector, not a click)
  // needs to pin the row it lands on too - this is the main way the focused
  // row actually changes while encoding, tabbing/arrowing cell to cell.
  // React's onFocus bubbles (unlike native DOM focus), so one listener here
  // catches a mouse click into a cell and a keyboard-driven focus change the
  // same way. Never clears the pin itself (no onBlur handler) - same as a
  // click, it stays pinned until a different row is focused or clicked.
  function handleFocus(e: ReactFocusEvent<HTMLDivElement>) {
    const row = (e.target as Element).closest("tbody tr");
    if (row) pinRow(row);
    pinCell(e.target as Element);
  }

  // Restores whatever row was focused last time, on mount and whenever
  // `focusStorageKey` itself changes (a different date/shift) - this is what
  // makes the outline survive navigating to a different page and back, since
  // that unmounts this component entirely and loses `focusRing`/
  // `focusedRowRef` otherwise. Only ever matches a row that's actually
  // rendered right now (via its `data-row-id`), so a stale id left over from
  // a product that's since been filtered/searched out, or removed, is
  // silently ignored rather than restoring a ring pointed at nothing.
  useEffect(() => {
    if (!focusStorageKey) return;
    const scrollEl = scrollRef.current;
    if (!scrollEl) return;
    let rowId: string | null;
    try {
      rowId = sessionStorage.getItem(focusStorageKey);
    } catch {
      rowId = null;
    }
    if (!rowId) return;
    const row = scrollEl.querySelector(
      `tbody tr[data-row-id="${CSS.escape(rowId)}"]`,
    );
    if (!row) return;
    focusedRowRef.current = row;
    setFocusRing(rectOf(row));
    // Deliberately mount/key-change only - re-running this on every
    // `rectOf` identity change (it's stable anyway) would fight the
    // ResizeObserver effect below for who gets the last word.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusStorageKey]);

  // The table was rendered again: a category opened or closed, a filter or a
  // sort moved rows, an import changed them. The pinned row may sit somewhere
  // else now, so follow it before the browser paints. (Nothing pinned: nothing
  // to measure.)
  const pinned = focusRing !== null || colRing !== null;
  const pinnedRef = useRef(pinned);
  useLayoutEffect(() => {
    pinnedRef.current = pinned;
  }, [pinned]);
  useLayoutEffect(() => {
    if (pinnedRef.current) remeasure();
  }, [children, remeasure]);

  // Layout also changes without a render here: the window resizing, a font
  // arriving, the Excel-style zoom control (ZoomControl.tsx) rescaling the
  // table via CSS `zoom`. The container and the table are both watched, since a
  // table can grow inside a container that keeps its size.
  //
  // Depends on WHETHER something is pinned, never on the measured rects: an
  // observer reports once as soon as it starts observing, so re-creating it for
  // every new rect would measure and render on every frame, forever.
  useEffect(() => {
    if (!pinned) return;
    const scrollEl = scrollRef.current;
    if (!scrollEl) return;
    const observer = new ResizeObserver(remeasure);
    observer.observe(scrollEl);
    for (const table of scrollEl.querySelectorAll("table")) observer.observe(table);
    return () => observer.disconnect();
  }, [pinned, remeasure]);

  return (
    <div
      ref={scrollRef}
      className={`ae-table-scroll table-scroll ${className}`.trim()}
      onClick={handleClick}
      onFocus={handleFocus}
    >
      {children}
      {colRing && (
        <div
          aria-hidden
          className="ae-col-focus"
          style={{
            top: colRing.top,
            left: colRing.left,
            width: colRing.width,
            height: colRing.height,
          }}
        />
      )}
      {focusRing && (
        <div
          aria-hidden
          className="ae-row-focus"
          style={{
            top: focusRing.top,
            left: focusRing.left,
            width: focusRing.width,
            height: focusRing.height,
          }}
        />
      )}
    </div>
  );
}
