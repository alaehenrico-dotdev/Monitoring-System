import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDraftBackups, discardDraftBackups, parkDraftsForLogout, restoreDraftBackup, syncDraftBackup } from "./draftBackup";

const SHEET = "ala-eh-pending:online:2026-12-01:NIGHT";
const ANA = 1;
const BEN = 2;
const edits = (n: number) => JSON.stringify({ 1: { rts: n } });
const stage = (n: number) => sessionStorage.setItem(SHEET, edits(n));
const staged = () => sessionStorage.getItem(SHEET);
/// A tab closed, or another one opened: sessionStorage starts empty.
const newTab = () => sessionStorage.clear();
const backups = () => Object.keys(localStorage).filter((k) => k.startsWith("ala-eh-draft-bak:"));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("whose unsaved edits they are", () => {
  it("parks edits left in the tab for their owner when somebody else signs in, and gives them back", () => {
    restoreDraftBackup(ANA);
    stage(5);
    // Ana's session ends and the page is reloaded: nothing parked her edits, the tab still has them.
    expect(restoreDraftBackup(BEN)).toBe(0);
    expect(staged()).toBeNull();
    stage(9); // Ben's own, on the same sheet
    syncDraftBackup(BEN);
    parkDraftsForLogout(BEN);
    expect(restoreDraftBackup(ANA)).toBe(1);
    expect(staged()).toBe(edits(5));
  });

  it("does not hand over undo history with them", () => {
    restoreDraftBackup(ANA);
    sessionStorage.setItem("ala-eh-history:x", "{}");
    restoreDraftBackup(BEN);
    expect(sessionStorage.getItem("ala-eh-history:x")).toBeNull();
  });

  it("the same person signing in again just carries on", () => {
    restoreDraftBackup(ANA);
    stage(5);
    restoreDraftBackup(ANA);
    expect(staged()).toBe(edits(5));
  });

  it("one person's log out leaves another's kept edits", () => {
    restoreDraftBackup(ANA);
    stage(5);
    parkDraftsForLogout(ANA);
    restoreDraftBackup(BEN);
    stage(9);
    syncDraftBackup(BEN);
    sessionStorage.removeItem(SHEET);
    discardDraftBackups(BEN);
    expect(restoreDraftBackup(BEN)).toBe(0);
    expect(restoreDraftBackup(ANA)).toBe(1);
    expect(staged()).toBe(edits(5));
  });

  it("keeps them even when there is no room to copy them", () => {
    restoreDraftBackup(ANA);
    stage(5);
    const set = Storage.prototype.setItem;
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
      if (this === localStorage && k.startsWith("ala-eh-draft-bak:")) throw new DOMException("full", "QuotaExceededError");
      set.call(this, k, v);
    });
    restoreDraftBackup(BEN);
    expect(staged()).toBeNull();
    full.mockRestore();
    restoreDraftBackup(ANA);
    expect(staged()).toBe(edits(5));
  });

  it("Data Reset still clears everyone's", () => {
    restoreDraftBackup(ANA);
    stage(5);
    parkDraftsForLogout(ANA);
    clearDraftBackups();
    expect(restoreDraftBackup(ANA)).toBe(0);
  });
});

describe("backups made by an older version (no user id in the key)", () => {
  const OLD_KEY = `ala-eh-draft-bak:${SHEET}`;
  const old = (tab: string) => localStorage.setItem(OLD_KEY, JSON.stringify({ value: edits(5), uid: ANA, tab, at: Date.now() }));

  it("are restored for their owner only, and move to the new key", () => {
    old("parked");
    expect(restoreDraftBackup(BEN)).toBe(0);
    discardDraftBackups(BEN);
    syncDraftBackup(BEN);
    expect(restoreDraftBackup(ANA)).toBe(1);
    expect(staged()).toBe(edits(5));
    expect(backups()).toEqual([`ala-eh-draft-bak:${ANA}:${SHEET}`]);
  });

  it("say whose edits a tab holds that was open during the update", () => {
    sessionStorage.setItem("ala-eh-tab-id", "t1");
    stage(5);
    old("t1");
    restoreDraftBackup(BEN);
    expect(staged()).toBeNull();
    restoreDraftBackup(ANA);
    expect(staged()).toBe(edits(5));
  });

  it("go away once the edits are saved", () => {
    sessionStorage.setItem("ala-eh-tab-id", "t1");
    old("t1");
    restoreDraftBackup(ANA);
    sessionStorage.removeItem(SHEET);
    syncDraftBackup(ANA);
    expect(backups()).toEqual([]);
  });
});

describe("a tab that is still open", () => {
  const leaveOpen = (visibility: "visible" | "hidden") => {
    vi.useFakeTimers();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(visibility);
    restoreDraftBackup(ANA);
    stage(5);
    syncDraftBackup(ANA);
    newTab();
  };

  it("keeps its edits while hidden, though its timer only runs once a minute", () => {
    leaveOpen("hidden");
    vi.advanceTimersByTime(90_000);
    expect(restoreDraftBackup(ANA)).toBe(0);
  });

  it("releases them soon after a crash when it was the visible one", () => {
    leaveOpen("visible");
    vi.advanceTimersByTime(21_000);
    expect(restoreDraftBackup(ANA)).toBe(1);
  });
});
