import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { showToast } from "../components/Toast";
import { dragTo, EMPTY_SELECTION, pressRow, selectedIds, type SelectionState } from "../utils/rowSelection";

/**
 * Excel-style multi-row selection for a table (see utils/rowSelection.ts for the
 * rules): press a row to select it, Shift+press for a range, Ctrl/Cmd+press to
 * add or remove one, or press and drag. Esc clears it, Ctrl+C copies it and
 * Delete clears it (when `onClear` is given) - never while typing in a field,
 * with text selected, or with a dialog open.
 *
 * `showBar` says when to draw the selection bar above the table. The bar pushes the
 * table down, so it must not come or go while the button is held: the row under a
 * still pointer would change and one click would count as a drag over 2-3 rows.
 *
 * `visibleIds` is the rows on screen in drawn order; a row that is collapsed or
 * filtered away drops out of the selection until it is back. The callbacks get
 * the selected ids in that order.
 */
export function useRowSelection({
  visibleIds,
  onCopy,
  onClear,
}: {
  visibleIds: readonly number[];
  onCopy: (ids: number[]) => void;
  onClear?: (ids: number[]) => void;
}) {
  const [selection, setSelection] = useState<SelectionState>(EMPTY_SELECTION);
  const dragging = useRef(false);
  // While the button is down: whether the bar was already there when it was pressed.
  const [heldBar, setHeldBar] = useState<boolean | null>(null);
  const selected = selectedIds(selection, visibleIds);
  const selectedSet = new Set(selected);
  const showBar = heldBar ?? selected.length > 0;

  const clear = useCallback(() => setSelection(EMPTY_SELECTION), []);
  const release = useCallback(() => {
    dragging.current = false;
    setHeldBar(null);
  }, []);
  function press(e: MouseEvent, id: number) {
    // The second press of a double-click is not a new pick: the bar the first one
    // opened has moved the table, so it would land on another row.
    if (e.button !== 0 || e.detail > 1) return;
    dragging.current = true;
    setHeldBar(showBar);
    const mods = { shift: e.shiftKey, toggle: e.ctrlKey || e.metaKey };
    setSelection((prev) => pressRow(prev, id, mods, visibleIds));
  }
  function enter(e: MouseEvent, id: number) {
    if (!dragging.current) return;
    // Let go where the page could not see it (outside the window): the drag is over.
    if ((e.buttons & 1) === 0) release();
    else setSelection((prev) => dragTo(prev, id));
  }

  // The latest ids and callbacks for the one document listener below, so it is
  // registered once instead of on every render.
  const latest = useRef({ selected, onCopy, onClear, clear });
  useLayoutEffect(() => {
    latest.current = { selected, onCopy, onClear, clear };
  });
  useEffect(() => {
    function onKey(e: globalThis.KeyboardEvent) {
      const a = latest.current;
      if (a.selected.length === 0) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable=true]")) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key === "Escape") {
        a.clear();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
        // A text selection the person made themselves keeps its own copy.
        if (window.getSelection()?.toString()) return;
        e.preventDefault();
        a.onCopy(a.selected);
      } else if (e.key === "Delete" && a.onClear) {
        e.preventDefault();
        a.onClear(a.selected);
      }
    }
    window.addEventListener("mouseup", release);
    window.addEventListener("blur", release);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mouseup", release);
      window.removeEventListener("blur", release);
      document.removeEventListener("keydown", onKey);
    };
  }, [release]);

  return { selected, selectedSet, showBar, press, enter, clear };
}

/// Puts tab-separated text on the clipboard (Excel pastes it as a grid) and says so.
export function copyRowsToClipboard(text: string, rowCount: number) {
  const write = navigator.clipboard?.writeText(text);
  if (!write) {
    showToast("Copy failed. Clipboard access is blocked.", "error");
    return;
  }
  write.then(
    () => showToast(`${rowCount} row${rowCount === 1 ? "" : "s"} copied.`, "success"),
    () => showToast("Copy failed. Clipboard access is blocked.", "error"),
  );
}
