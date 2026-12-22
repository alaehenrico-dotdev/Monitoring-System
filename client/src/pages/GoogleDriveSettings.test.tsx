import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { DriveStatus } from "../api/drive";
import { GoogleDriveSettings } from "./GoogleDriveSettings";

const api = vi.hoisted(() => ({
  getDriveStatus: vi.fn(),
  startDriveConnect: vi.fn(),
  disconnectDrive: vi.fn(),
  updateDriveSettings: vi.fn(),
  backupToDriveNow: vi.fn(),
}));
vi.mock("../api/drive", () => api);
const opts = vi.hoisted(() => ({ getReportOptions: vi.fn(), updateReportOptions: vi.fn() }));
vi.mock("../api/appSettings", () => opts);
const nav = vi.hoisted(() => ({ goTo: vi.fn() }));
vi.mock("../utils/navigate", () => nav);

const REDIRECT = "http://localhost:8080/api/drive/oauth/callback";
const base: DriveStatus = {
  configured: true,
  redirectUri: REDIRECT,
  connected: false,
  accountEmail: null,
  accountName: null,
  connectedAt: null,
  lastBackupAt: null,
  lastReportAt: null,
  nextBackupAt: null,
  lastError: null,
  settings: null,
  recent: [],
};
const connected = (over: Partial<DriveStatus> = {}): DriveStatus => ({
  ...base,
  connected: true,
  accountEmail: "owner@gmail.com",
  accountName: "Owner Name",
  settings: { autoBackup: true, backupWeekday: 5, backupHourUtc: 18, keepBackups: 14, saveExports: true },
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  opts.getReportOptions.mockResolvedValue({ hideEmptyRows: false, hideEmptyColumns: false });
  window.history.replaceState(null, "", "/settings");
  // Manila: UTC+8, so the stored 18:00 UTC reads as 2:00 AM.
  vi.spyOn(Date.prototype, "getTimezoneOffset").mockReturnValue(-480);
});
afterEach(() => vi.restoreAllMocks());

async function show(status: DriveStatus) {
  api.getDriveStatus.mockResolvedValue(status);
  render(<GoogleDriveSettings />);
  await screen.findByText("Google Drive");
  await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
}

/// Connecting asks for the admin's own password first.
function confirmWith(password: string) {
  fireEvent.change(screen.getByRole("dialog").querySelector('input[type="password"]') as HTMLInputElement, { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: "Continue to Google" }));
}

describe("before it is connected", () => {
  it("says the server needs setting up, and shows the redirect address to register with Google", async () => {
    await show({ ...base, configured: false });
    expect(screen.getByText(/not set up on this server yet/i)).toBeInTheDocument();
    expect(screen.getByText(REDIRECT)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Connect Google Drive/ })).toBeNull();
  });

  it("offers Connect, and sends the browser to Google's consent address once the password is given", async () => {
    api.startDriveConnect.mockResolvedValue({ url: "https://accounts.google.com/o/oauth2/v2/auth?state=abc" });
    await show(base);
    fireEvent.click(screen.getByRole("button", { name: /Connect Google Drive/ }));
    expect(screen.getByRole("button", { name: "Continue to Google" })).toBeDisabled();
    expect(api.startDriveConnect).not.toHaveBeenCalled();
    confirmWith("my-admin-pw");
    await waitFor(() => expect(nav.goTo).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?state=abc"));
    expect(api.startDriveConnect).toHaveBeenCalledWith("my-admin-pw");
  });

  it("warns, rather than letting it fail at Google, when opened from a LAN address", async () => {
    const real = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...real, protocol: "http:", hostname: "192.168.1.155", search: "", pathname: "/settings" } });
    try {
      await show(base);
      expect(screen.getByRole("alert")).toHaveTextContent(/http:\/\/localhost/);
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: real });
    }
  });

  it("does not warn on localhost", async () => {
    await show(base);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the reason when Connect itself fails", async () => {
    api.startDriveConnect.mockRejectedValue(new Error("Google Drive is not set up on this server"));
    await show(base);
    fireEvent.click(screen.getByRole("button", { name: /Connect Google Drive/ }));
    confirmWith("my-admin-pw");
    expect(await screen.findByText(/not set up on this server/)).toBeInTheDocument();
    expect(nav.goTo).not.toHaveBeenCalled();
  });
});

describe("coming back from Google", () => {
  it("tells the admin it worked, then clears the address bar so a refresh does not repeat it", async () => {
    window.history.replaceState(null, "", "/settings?drive=connected");
    await show(connected());
    expect(await screen.findByText("Google Drive is connected.")).toBeInTheDocument();
    expect(window.location.search).toBe("");
  });

  it("shows Google's refusal and the server's reason for a failed connect", async () => {
    window.history.replaceState(null, "", "/settings?drive=denied");
    await show(base);
    expect(await screen.findByText(/access was declined/)).toBeInTheDocument();

    window.history.replaceState(null, "", "/settings?drive=error&reason=This%20connect%20link%20has%20expired");
    render(<GoogleDriveSettings />);
    expect(await screen.findByText("This connect link has expired")).toBeInTheDocument();
  });
});

describe("once connected", () => {
  it("shows the account and its settings", async () => {
    await show(connected());
    expect(screen.getByText("Owner Name")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /every week/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /copy of every Excel/ })).toBeChecked();
    expect(screen.getByLabelText("Number of backups to keep")).toHaveValue(14);
  });

  it("shows the backup time on the person's own clock, not in UTC", async () => {
    await show(connected());
    expect(screen.getByLabelText("Time of the weekly backup")).toHaveDisplayValue("2:00 AM");
  });

  it("saves a new backup time as the UTC hour the server stores", async () => {
    api.updateDriveSettings.mockResolvedValue(connected());
    await show(connected());
    fireEvent.change(screen.getByLabelText("Time of the weekly backup"), { target: { value: "3" } });
    await waitFor(() => expect(api.updateDriveSettings).toHaveBeenCalledWith({ backupHourUtc: 19 }));
  });

  it("defaults to Saturday on the person's own clock (stored as Friday 18:00 UTC)", async () => {
    await show(connected());
    expect(screen.getByLabelText("Day of the weekly backup")).toHaveDisplayValue("Saturday");
    expect(screen.getByLabelText("Time of the weekly backup")).toHaveDisplayValue("2:00 AM");
  });

  it("saves a new day as the UTC day the server stores", async () => {
    api.updateDriveSettings.mockResolvedValue(connected());
    await show(connected());
    fireEvent.change(screen.getByLabelText("Day of the weekly backup"), { target: { value: "3" } }); // Wednesday
    await waitFor(() => expect(api.updateDriveSettings).toHaveBeenCalledWith({ backupWeekday: 2 })); // Tuesday 18:00 UTC
  });

  it("changes the stored day too when a new hour crosses midnight in UTC", async () => {
    api.updateDriveSettings.mockResolvedValue(connected());
    await show(connected());
    // Saturday 8:00 AM in Manila is Saturday 00:00 UTC: both the day and the hour move.
    fireEvent.change(screen.getByLabelText("Time of the weekly backup"), { target: { value: "8" } });
    await waitFor(() => expect(api.updateDriveSettings).toHaveBeenCalledWith({ backupWeekday: 6, backupHourUtc: 0 }));
  });

  it("falls back to plain UTC hours in a half-hour time zone instead of guessing", async () => {
    vi.spyOn(Date.prototype, "getTimezoneOffset").mockReturnValue(-330);
    await show(connected());
    expect(screen.getByLabelText("Time of the weekly backup")).toHaveDisplayValue("18:00 UTC");
    expect(screen.getByLabelText("Day of the weekly backup")).toHaveDisplayValue("Friday");
  });

  it("hides the time picker while the daily backup is off", async () => {
    await show(connected({ settings: { autoBackup: false, backupWeekday: 5, backupHourUtc: 18, keepBackups: 14, saveExports: true } }));
    expect(screen.queryByLabelText("Time of the weekly backup")).toBeNull();
  });

  it("applies each switch the moment it is changed", async () => {
    api.updateDriveSettings.mockResolvedValue(connected());
    await show(connected());
    fireEvent.click(screen.getByRole("checkbox", { name: /every week/ }));
    await waitFor(() => expect(api.updateDriveSettings).toHaveBeenLastCalledWith({ autoBackup: false }));
    fireEvent.click(screen.getByRole("checkbox", { name: /copy of every Excel/ }));
    await waitFor(() => expect(api.updateDriveSettings).toHaveBeenLastCalledWith({ saveExports: false }));
  });

  it("commits a valid number of backups to keep when leaving the field", async () => {
    api.updateDriveSettings.mockResolvedValue(connected());
    await show(connected());
    const input = screen.getByLabelText("Number of backups to keep");
    fireEvent.change(input, { target: { value: "30" } });
    fireEvent.blur(input);
    await waitFor(() => expect(api.updateDriveSettings).toHaveBeenCalledWith({ keepBackups: 30 }));
  });

  it.each(["0", "400", "2.5", ""])("refuses %j as a number of backups to keep, and puts the old value back", async (bad) => {
    await show(connected());
    const input = screen.getByLabelText("Number of backups to keep");
    fireEvent.change(input, { target: { value: bad } });
    fireEvent.blur(input);
    expect(await screen.findByText("Enter 1 to 365 backups.")).toBeInTheDocument();
    expect(input).toHaveValue(14);
    expect(api.updateDriveSettings).not.toHaveBeenCalled();
  });

  it("backs up on demand and reports the file", async () => {
    api.backupToDriveNow.mockResolvedValue({ fileName: "ala-eh-backup-2026-10-22-1830.sql.gz", sizeBytes: 2_621_440, status: connected({ lastBackupAt: "2026-10-22T10:30:00Z" }) });
    await show(connected());
    fireEvent.click(screen.getByRole("button", { name: /Back up to Drive now/ }));
    expect(await screen.findByText(/ala-eh-backup-2026-10-22-1830\.sql\.gz \(2\.5 MB\)/)).toBeInTheDocument();
  });

  it("shows why a backup failed", async () => {
    api.backupToDriveNow.mockRejectedValue(new Error("Uploading to Drive failed (403): Quota exceeded"));
    await show(connected());
    fireEvent.click(screen.getByRole("button", { name: /Back up to Drive now/ }));
    expect(await screen.findByText(/Quota exceeded/)).toBeInTheDocument();
  });

  it("asks before disconnecting, and does nothing if the admin cancels", async () => {
    await show(connected());
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(api.disconnectDrive).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeInTheDocument();
    expect(api.disconnectDrive).not.toHaveBeenCalled();
  });

  it("disconnects once confirmed, and goes back to the connect screen", async () => {
    api.disconnectDrive.mockResolvedValue(base);
    await show(connected());
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    fireEvent.click(screen.getByRole("button", { name: /Yes, disconnect/ }));
    expect(await screen.findByRole("button", { name: /Connect Google Drive/ })).toBeInTheDocument();
  });

  it("shows a revoked-access problem prominently, with a way to reconnect", async () => {
    api.startDriveConnect.mockResolvedValue({ url: "https://accounts.google.com/x" });
    await show(connected({ lastError: "Google no longer accepts this connection - reconnect Google Drive." }));
    expect(screen.getByRole("alert")).toHaveTextContent(/reconnect Google Drive/);
    fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));
    confirmWith("my-admin-pw");
    await waitFor(() => expect(nav.goTo).toHaveBeenCalledWith("https://accounts.google.com/x"));
  });

  it("lists recent uploads with their result", async () => {
    await show(
      connected({
        recent: [
          { id: 2, kind: "export", fileName: "daily-out.csv", sizeBytes: 2048, status: "FAILED", error: "Quota exceeded", createdAt: "2026-10-22T10:00:00Z" },
          { id: 1, kind: "backup", fileName: "ala-eh-backup.sql.gz", sizeBytes: 3_145_728, status: "OK", error: null, createdAt: "2026-10-22T02:00:00Z" },
        ],
      }),
    );
    const rows = within(screen.getByRole("region", { name: "Recent activity" })).getAllByRole("listitem");
    expect(within(rows[0]).getByText("Failed")).toBeInTheDocument();
    expect(within(rows[0]).getByText(/2.0 KB/)).toBeInTheDocument();
    expect(within(rows[1]).getByText("Saved")).toBeInTheDocument();
    expect(within(rows[1]).getByText(/3.0 MB/)).toBeInTheDocument();
  });

  it("says the backup is weekly, and when the next one is due", async () => {
    await show(connected({ nextBackupAt: "2026-10-31T18:00:00Z" }));
    const card = screen.getByRole("region", { name: "Database backup" });
    expect(within(card).getByRole("checkbox", { name: /every week/ })).toBeChecked();
    expect(within(card).getByLabelText("Time of the weekly backup")).toBeInTheDocument();
    expect(within(card).getByText(/Next backup/)).toBeInTheDocument();
  });

  it("shows no next-backup time while the weekly backup is off", async () => {
    await show(connected({ nextBackupAt: null, settings: { autoBackup: false, backupWeekday: 5, backupHourUtc: 18, keepBackups: 14, saveExports: true } }));
    expect(screen.queryByText(/Next backup/)).toBeNull();
  });

  it("says the daily reports are saved automatically, and where", async () => {
    await show(connected({ lastReportAt: "2026-10-22T10:30:00Z" }));
    const card = screen.getByRole("region", { name: "Daily reports" });
    expect(within(card).getByText("Automatic")).toBeInTheDocument();
    expect(within(card).getByText("Ala Eh Stock Monitoring - Reports / year / month")).toBeInTheDocument();
    expect(within(card).getByText(/Last saved/)).toBeInTheDocument();
    // Saving itself cannot be switched off. The only switches are for what the PDF leaves out.
    const boxes = await within(card).findAllByRole("checkbox");
    expect(boxes.map((b) => b.closest("label")?.textContent)).toEqual([
      "Leave out products with no figures that day",
      "Leave out columns that are empty for every product",
    ]);
  });

  it("says no report has been saved yet before the first one", async () => {
    await show(connected());
    expect(within(screen.getByRole("region", { name: "Daily reports" })).getByText(/No report has been saved yet/)).toBeInTheDocument();
  });

  it("marks the backup and export cards Off when their switches are off", async () => {
    await show(connected({ settings: { autoBackup: false, backupWeekday: 5, backupHourUtc: 18, keepBackups: 14, saveExports: false } }));
    expect(within(screen.getByRole("region", { name: "Database backup" })).getByText("Off")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Export copies" })).getByText("Off")).toBeInTheDocument();
  });

  it("labels each upload's type and filters the activity by it", async () => {
    await show(
      connected({
        recent: [
          { id: 3, kind: "report", fileName: "daily-report-2026-10-22.xlsx", sizeBytes: 9000, status: "OK", error: null, createdAt: "2026-10-22T10:30:00Z" },
          { id: 2, kind: "export", fileName: "daily-out.csv", sizeBytes: 2048, status: "OK", error: null, createdAt: "2026-10-22T10:00:00Z" },
          { id: 1, kind: "backup", fileName: "ala-eh-backup.sql.gz", sizeBytes: 3_145_728, status: "OK", error: null, createdAt: "2026-10-22T02:00:00Z" },
        ],
      }),
    );
    expect(within(screen.getByRole("region", { name: "Recent activity" })).getAllByRole("listitem")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Reports" }));
    const rows = within(screen.getByRole("region", { name: "Recent activity" })).getAllByRole("listitem");
    expect(rows).toHaveLength(1);
    expect(within(rows[0]).getByText(/^Report ·/)).toBeInTheDocument();
    expect(within(rows[0]).getByText("daily-report-2026-10-22.xlsx")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Backups" }));
    expect(screen.getByText("ala-eh-backup.sql.gz")).toBeInTheDocument();
    expect(screen.queryByText("daily-out.csv")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(within(screen.getByRole("region", { name: "Recent activity" })).getAllByRole("listitem")).toHaveLength(3);
  });

  it("says so when a filter has nothing, and counts failed uploads up top with the reason in the row", async () => {
    await show(
      connected({
        recent: [{ id: 1, kind: "report", fileName: "daily-report-2026-10-22.xlsx", sizeBytes: 9000, status: "FAILED", error: "Drive is full", createdAt: "2026-10-22T10:30:00Z" }],
      }),
    );
    expect(screen.getByText("1 failed")).toBeInTheDocument();
    expect(screen.getAllByText("Drive is full").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Backups" }));
    expect(screen.getByText("Nothing of this kind in the recent activity.")).toBeInTheDocument();
  });
});

describe("Daily Report PDF: leaving out empty rows and columns", () => {
  it("shows both switches OFF by default, so the report lists everything", async () => {
    await show(connected());
    expect(screen.getByLabelText(/Leave out products with no figures/)).not.toBeChecked();
    expect(screen.getByLabelText(/Leave out columns that are empty/)).not.toBeChecked();
  });

  it("shows a switch as on when the admin turned it on", async () => {
    opts.getReportOptions.mockResolvedValue({ hideEmptyRows: true, hideEmptyColumns: false });
    await show(connected());
    await waitFor(() => expect(screen.getByLabelText(/Leave out products with no figures/)).toBeChecked());
    expect(screen.getByLabelText(/Leave out columns that are empty/)).not.toBeChecked();
  });

  it("saves one switch at a time and shows the saved result", async () => {
    opts.updateReportOptions.mockResolvedValue({ hideEmptyRows: true, hideEmptyColumns: false });
    await show(connected());
    fireEvent.click(await screen.findByLabelText(/Leave out products with no figures/));
    await waitFor(() => expect(opts.updateReportOptions).toHaveBeenCalledWith({ hideEmptyRows: true }));
    await waitFor(() => expect(screen.getByLabelText(/Leave out products with no figures/)).toBeChecked());
    expect(screen.getByLabelText(/Leave out columns that are empty/)).not.toBeChecked();
  });

  it("saves the column switch on its own", async () => {
    opts.updateReportOptions.mockResolvedValue({ hideEmptyRows: false, hideEmptyColumns: true });
    await show(connected());
    fireEvent.click(await screen.findByLabelText(/Leave out columns that are empty/));
    await waitFor(() => expect(opts.updateReportOptions).toHaveBeenCalledWith({ hideEmptyColumns: true }));
  });

  it("says totals do not change, and that the Summary lists what was left out", async () => {
    await show(connected());
    expect(await screen.findByText(/totals do not change/i)).toBeInTheDocument();
  });

  it("leaves the switches out, without breaking the page, when the options cannot be read", async () => {
    opts.getReportOptions.mockRejectedValue(new Error("nope"));
    await show(connected());
    expect(screen.getByText("Daily reports")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Leave out products with no figures/)).toBeNull();
  });
});
