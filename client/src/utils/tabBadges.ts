import { useSyncExternalStore } from "react";

/// The "something new" dots on the header tabs. The server tags each change with the
/// pages it touched (lib/realtime.ts SCOPES); a tab you are not looking at gets a dot
/// until you open it. Your own saves never light a dot - you made that change.

/// How long after one of your own writes a broadcast is taken to be the echo of it.
const OWN_WRITE_WINDOW_MS = 6000;

let lastOwnWriteAt = 0;
let badged: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());

/// Called by the API layer whenever this browser sends a change (POST/PUT/PATCH/DELETE).
export function noteOwnWrite(): void {
  lastOwnWriteAt = Date.now();
}

const samePage = (a: string, b: string) => a === b || b.startsWith(a + "/");

/// A broadcast arrived touching `scopes`; `currentPath` is the page being viewed.
export function markTabsNew(scopes: readonly string[], currentPath: string): void {
  if (Date.now() - lastOwnWriteAt < OWN_WRITE_WINDOW_MS) return;
  const add = scopes.filter((s) => !samePage(s, currentPath) && !badged.has(s));
  if (add.length === 0) return;
  badged = new Set([...badged, ...add]);
  emit();
}

/// Opening a tab reads it.
export function clearTabBadge(path: string): void {
  const hit = [...badged].filter((s) => samePage(s, path));
  if (hit.length === 0) return;
  badged = new Set([...badged].filter((s) => !hit.includes(s)));
  emit();
}

export function clearAllTabBadges(): void {
  if (badged.size === 0) return;
  badged = new Set();
  emit();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useTabBadges(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => badged, () => badged);
}
