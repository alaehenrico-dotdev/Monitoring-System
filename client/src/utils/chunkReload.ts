/// When the page was last reloaded for this reason (sessionStorage: this tab only).
const RELOADED_KEY = "ala-eh-chunk-reload";
/// Failing again this soon means the reload did not help, so a second one would not either.
const RETRY_AFTER_MS = 10 * 60 * 1000;

/// What the browsers say when a page's code file cannot be loaded (Chrome/Edge, Firefox, Safari twice), and what
/// Vite says when its stylesheet cannot.
const CHUNK_ERROR =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|is not a valid JavaScript MIME type|Unable to preload CSS/i;

/// True when a page failed to open because its code file is gone, which is what a tab left open across a deploy
/// runs into: it asks for a file of the previous version.
export function isChunkLoadError(error: unknown): boolean {
  return error instanceof Error && CHUNK_ERROR.test(error.message);
}

/// Reloads the page to pick up the current version, at most once per RETRY_AFTER_MS. Staged entries survive it: the
/// entry pages keep them in sessionStorage (see unsavedWork.ts). Returns false when it must not reload: offline,
/// where the app would be swapped for the browser's own error page, or where storage is blocked and a loop could
/// not be prevented.
export function reloadOnceForNewVersion(reload: () => void = () => window.location.reload()): boolean {
  if (!navigator.onLine) return false;
  try {
    const last = Number(sessionStorage.getItem(RELOADED_KEY));
    if (last && Date.now() - last < RETRY_AFTER_MS) return false;
    sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
  } catch {
    return false;
  }
  // After the failed page has finished unmounting, so its "leave site?" guard is gone (the entries are kept anyway).
  setTimeout(reload, 0);
  return true;
}
