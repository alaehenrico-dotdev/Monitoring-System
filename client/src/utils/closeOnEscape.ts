import { useEffect, useRef } from "react";

/// The dialogs open right now, oldest first. One shared listener answers Escape for all of them: with a listener
/// each, every open dialog heard the same key press and a confirmation took the dialog under it along.
const openDialogs: { current: () => void }[] = [];

function onKeyDown(e: KeyboardEvent) {
  // Already used by something on top (the search panel, a cell's history): it closed itself.
  if (e.key !== "Escape" || e.defaultPrevented) return;
  openDialogs.at(-1)?.current();
}

/// Closes a dialog on Escape while it is the one opened last. A dialog that may not be dismissed passes a function
/// that does nothing, and still keeps Escape from the dialogs under it.
export function useCloseOnEscape(onClose: () => void) {
  const latest = useRef(onClose);
  useEffect(() => {
    latest.current = onClose;
  });

  useEffect(() => {
    if (openDialogs.length === 0) window.addEventListener("keydown", onKeyDown);
    openDialogs.push(latest);
    return () => {
      openDialogs.splice(openDialogs.indexOf(latest), 1);
      if (openDialogs.length === 0) window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
}
