/**
 * Crash/close-proof copy of the staged-but-unsaved edits.
 *
 * The entry pages keep in-progress work in sessionStorage (see
 * hooks/usePendingEntryChanges.ts and pages/ManualCountPage.tsx). That
 * survives navigation and a page reload, but not closing the tab or the
 * desktop window, a crash, or a power cut. This module mirrors those same
 * keys into localStorage and puts them back the next time the same person
 * signs in - the pages themselves are untouched, they simply find their
 * drafts in sessionStorage again, exactly as if the tab had never closed.
 *
 * Rules that keep this from ever doing damage:
 *  - A backup is only restored for the user who made it, and is kept under
 *    that user's id, so two people's edits to the same sheet never overwrite
 *    each other.
 *  - The staged edits in a tab belong to the user who was signed in when they
 *    were made: if somebody else signs in on it they are parked for their
 *    owner first, never shown to (or saved by) the new person.
 *  - Nobody's backup is removed because another person signed in or out.
 *  - A backup is only restored into a tab that has no staged edits of its
 *    own for that key (never overwrites newer work).
 *  - A backup owned by a tab that is still open (recent heartbeat) is left
 *    alone, so two open tabs don't steal each other's drafts.
 *  - Backups older than a week are dropped.
 *  - Saving, discarding, logging out and Data Reset all remove the staged
 *    edits from sessionStorage; the next sync (or discardDraftBackups /
 *    clearDraftBackups) removes the matching backup, so already-saved work is
 *    not resurrected.
 *
 * Restored edits keep their baselines, so the pages' existing conflict
 * detection still flags anything someone else changed in the meantime.
 */
import { clearAllHistory } from "./sessionHistory";
import { ENTRY_PREFIX, MANUAL_COUNT_PREFIX } from "./unsavedWork";

// Must stay in sync with the keys those pages/hooks write (see the header of
// utils/unsavedWork.ts for the same note).
const BASELINE_PREFIX = "ala-eh-baseline:";
const EXTRA_COLUMNS_PREFIX = "ala-eh-extracols:";
const TRACKED_PREFIXES = [
  ENTRY_PREFIX,
  MANUAL_COUNT_PREFIX,
  BASELINE_PREFIX,
  EXTRA_COLUMNS_PREFIX,
];

/// A backup's key is this, the owner's user id, and the staged key it copies
/// ("ala-eh-draft-bak:7:ala-eh-pending:..."). Older versions left the id out of
/// the key (it was only inside the value); those are still read.
const BACKUP_PREFIX = "ala-eh-draft-bak:";
/// sessionStorage: whose staged edits this tab holds.
const OWNER_KEY = "ala-eh-draft-owner";
/// sessionStorage: parked edits that could not be copied to localStorage (it is
/// full), set aside in this tab under their owner's id.
const STASH_PREFIX = "ala-eh-draft-stash:";
const ALIVE_PREFIX = "ala-eh-tab-alive:";
const TAB_ID_KEY = "ala-eh-tab-id";
/// Owner value for backups parked by a deliberate log out - no tab is "alive"
/// under this id, so the same user's next sign-in restores them.
const PARKED = "parked";

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/// A tab counts as open if it wrote its heartbeat this recently.
const ALIVE_WINDOW_MS = 20_000;
/// A hidden tab's timers run as rarely as once a minute, so its heartbeat is
/// dated this far ahead: it still counts as open until the next one. A visible
/// tab's is not, so edits from a crash can be restored soon afterwards.
const HIDDEN_AHEAD_MS = 3 * 60_000;

interface Backup {
  value: string;
  uid: number;
  tab: string;
  at: number;
}

function isTracked(key: string): boolean {
  return TRACKED_PREFIXES.some((p) => key.startsWith(p));
}

function tabId(): string {
  try {
    let id = sessionStorage.getItem(TAB_ID_KEY);
    if (!id) {
      id = `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
      sessionStorage.setItem(TAB_ID_KEY, id);
    }
    return id;
  } catch {
    return "no-session-storage";
  }
}

function readBackup(raw: string | null): Backup | null {
  if (!raw) return null;
  try {
    const b = JSON.parse(raw) as Partial<Backup>;
    if (
      typeof b.value !== "string" ||
      typeof b.uid !== "number" ||
      typeof b.tab !== "string" ||
      typeof b.at !== "number"
    )
      return null;
    return b as Backup;
  } catch {
    return null;
  }
}

function sessionKeys(): string[] {
  const keys: string[] = [];
  for (let i = 0; i < sessionStorage.length; i++) {
    const k = sessionStorage.key(i);
    if (k && isTracked(k)) keys.push(k);
  }
  return keys;
}

function backupKeys(): string[] {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(BACKUP_PREFIX)) keys.push(k);
  }
  return keys;
}

const backupKeyFor = (userId: number, key: string) =>
  `${BACKUP_PREFIX}${userId}:${key}`;

/// The staged key a backup copies, whichever format its own key is in.
const originalKeyOf = (backupKey: string) =>
  backupKey.slice(BACKUP_PREFIX.length).replace(/^\d+:/, "");

/// This tab's backups of one user's edits.
function ownBackups(userId: number, tab: string): string[] {
  return backupKeys().filter((k) => {
    const b = readBackup(localStorage.getItem(k));
    return b !== null && b.tab === tab && b.uid === userId;
  });
}

function isTabAlive(tab: string, now: number): boolean {
  const beat = Number(localStorage.getItem(ALIVE_PREFIX + tab));
  return Number.isFinite(beat) && beat > 0 && now - beat < ALIVE_WINDOW_MS;
}

/**
 * Mirrors this tab's staged edits into localStorage, and removes the backups
 * of edits that are no longer staged (saved or discarded). Cheap - a handful
 * of small keys - so it is safe to call every second and on page hide.
 * Best effort: blocked or full storage just means no backup, never an error.
 */
export function syncDraftBackup(userId: number): void {
  try {
    const me = tabId();
    const now = Date.now();
    const hidden = document.visibilityState === "hidden";
    localStorage.setItem(ALIVE_PREFIX + me, String(hidden ? now + HIDDEN_AHEAD_MS : now));

    const live = new Set<string>();
    for (const key of sessionKeys()) {
      const value = sessionStorage.getItem(key);
      if (value === null) continue;
      const backupKey = backupKeyFor(userId, key);
      live.add(backupKey);
      const existing = readBackup(localStorage.getItem(backupKey));
      if (
        existing &&
        existing.value === value &&
        existing.tab === me
      )
        continue;
      const next: Backup = { value, uid: userId, tab: me, at: now };
      localStorage.setItem(backupKey, JSON.stringify(next));
    }

    // Edits this tab no longer has staged were saved or discarded - their
    // backup must go too (as must one under an older version's key, now copied
    // above). Other tabs', other people's and parked backups stay put.
    for (const k of ownBackups(userId, me))
      if (!live.has(k)) localStorage.removeItem(k);

    // Heartbeats of tabs that closed long ago.
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(ALIVE_PREFIX)) continue;
      if (now - Number(localStorage.getItem(k)) > MAX_AGE_MS)
        localStorage.removeItem(k);
    }
  } catch {
    // Best effort.
  }
}

/// Marks this tab as closed, so a tab opened right afterwards can restore its
/// backups immediately instead of waiting out the heartbeat window.
export function releaseTab(): void {
  try {
    localStorage.removeItem(ALIVE_PREFIX + tabId());
  } catch {
    // Best effort.
  }
}

/// Whose staged edits this tab holds. Falls back to its own backups for edits
/// staged before the owner was written down.
function stagedOwner(): number | null {
  const marked = Number(sessionStorage.getItem(OWNER_KEY));
  if (Number.isInteger(marked) && marked > 0) return marked;
  const staged = new Set(sessionKeys());
  const me = tabId();
  for (const k of backupKeys()) {
    const b = readBackup(localStorage.getItem(k));
    if (b && b.tab === me && staged.has(originalKeyOf(k))) return b.uid;
  }
  return null;
}

/**
 * Puts backed-up edits for `userId` back into this tab's sessionStorage.
 * Call it after sign-in and BEFORE the pages mount - they read their drafts
 * once, when they mount. Returns how many sheets (a sheet = one page's
 * date/shift) were restored, for the "recovered" notice.
 *
 * Edits a different person left staged in this tab (their session ended and the
 * page was reloaded, so nothing parked them) are parked for them first.
 */
export function restoreDraftBackup(userId: number): number {
  let restoredSheets = 0;
  try {
    const owner = stagedOwner();
    if (owner !== null && owner !== userId) parkDraftsForLogout(owner);
    sessionStorage.setItem(OWNER_KEY, String(userId));

    const stash = `${STASH_PREFIX}${userId}:`;
    for (const k of Object.keys(sessionStorage)) {
      if (!k.startsWith(stash)) continue;
      const original = k.slice(stash.length);
      const value = sessionStorage.getItem(k);
      sessionStorage.removeItem(k);
      if (value !== null && sessionStorage.getItem(original) === null)
        sessionStorage.setItem(original, value);
    }

    const me = tabId();
    const now = Date.now();
    const mine: { k: string; b: Backup }[] = [];
    for (const k of backupKeys()) {
      const b = readBackup(localStorage.getItem(k));
      if (!b || now - b.at > MAX_AGE_MS) localStorage.removeItem(k);
      else if (b.uid === userId) mine.push({ k, b });
    }
    // Newest first: an older version's key can hold an earlier copy of a sheet.
    mine.sort((x, y) => y.b.at - x.b.at);
    for (const { k, b } of mine) {
      if (b.tab !== me && isTabAlive(b.tab, now)) continue;

      const original = originalKeyOf(k);
      if (sessionStorage.getItem(original) !== null) continue; // newer work already here

      sessionStorage.setItem(original, b.value);
      const backupKey = backupKeyFor(userId, original);
      localStorage.setItem(backupKey, JSON.stringify({ ...b, tab: me }));
      if (k !== backupKey) localStorage.removeItem(k);
      if (
        original.startsWith(ENTRY_PREFIX) ||
        original.startsWith(MANUAL_COUNT_PREFIX)
      )
        restoredSheets++;
    }
  } catch {
    // Best effort.
  }
  return restoredSheets;
}

/**
 * Log out while keeping the edits for the same person's next sign-in: takes
 * a final backup, hands it to the "parked" owner so no sync can sweep it,
 * then clears the staged edits from this tab (so nobody else signing in on
 * it sees them).
 */
export function parkDraftsForLogout(userId: number): void {
  try {
    syncDraftBackup(userId);
    for (const k of ownBackups(userId, tabId())) {
      const b = readBackup(localStorage.getItem(k));
      if (b) localStorage.setItem(k, JSON.stringify({ ...b, tab: PARKED }));
    }
    for (const k of sessionKeys()) {
      const value = sessionStorage.getItem(k);
      const backup = readBackup(localStorage.getItem(backupKeyFor(userId, k)));
      sessionStorage.removeItem(k);
      if (value !== null && backup?.value !== value)
        sessionStorage.setItem(`${STASH_PREFIX}${userId}:${k}`, value);
    }
    // Undo history could put the same edits back on screen.
    clearAllHistory();
    sessionStorage.removeItem(OWNER_KEY);
  } catch {
    // Best effort.
  }
}

/// Drops the backups of the edits `userId` had staged in this tab: a confirmed
/// log out, where they were just told those edits are discarded. Everyone
/// else's, and their own from another open tab, are left alone.
export function discardDraftBackups(userId: number): void {
  try {
    for (const k of ownBackups(userId, tabId())) localStorage.removeItem(k);
  } catch {
    // Best effort.
  }
}

/// Drops every backup, whoever made it. For Data Reset and Restore, where
/// restoring would write edits against data that no longer exists.
export function clearDraftBackups(): void {
  try {
    for (const k of backupKeys()) localStorage.removeItem(k);
    for (const k of Object.keys(sessionStorage))
      if (k.startsWith(STASH_PREFIX)) sessionStorage.removeItem(k);
  } catch {
    // Best effort.
  }
}
