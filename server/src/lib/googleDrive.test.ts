import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sleep = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../utils/resilience", async (original) => ({ ...(await original<object>()), sleep }));

import {
  buildAuthUrl,
  createFolder,
  DriveApiError,
  DriveAuthError,
  exchangeCode,
  findFolders,
  getFolder,
  listFolder,
  renameFolder,
  refreshAccessToken,
  resetDriveBreaker,
  trashFile,
  uploadFile,
  uploadTimeoutMs,
} from "./googleDrive";

const client = { clientId: "cid.apps.googleusercontent.com", clientSecret: "shh", redirectUri: "http://localhost:8080/api/drive/oauth/callback" };

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  sleep.mockClear();
  resetDriveBreaker();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("buildAuthUrl", () => {
  const url = new URL(buildAuthUrl(client, "signed-state"));
  const p = url.searchParams;

  it("asks only for the narrow drive.file scope plus the account's email and name", () => {
    expect(p.get("scope")?.split(" ")).toEqual(["https://www.googleapis.com/auth/drive.file", "openid", "email", "profile"]);
    expect(p.get("scope")).not.toMatch(/auth\/drive(\s|$)/);
  });

  it("asks for offline access with a fresh consent so Google returns a refresh token", () => {
    expect(p.get("access_type")).toBe("offline");
    expect(p.get("prompt")).toBe("consent");
  });

  it("carries the client, redirect and state through", () => {
    expect(p.get("client_id")).toBe(client.clientId);
    expect(p.get("redirect_uri")).toBe(client.redirectUri);
    expect(p.get("state")).toBe("signed-state");
    expect(url.origin).toBe("https://accounts.google.com");
  });
});

describe("token requests", () => {
  it("exchanges a code for tokens", async () => {
    fetchMock.mockResolvedValue(json({ access_token: "at", refresh_token: "rt", expires_in: 3599 }));
    expect(await exchangeCode(client, "the-code")).toEqual({ accessToken: "at", refreshToken: "rt", expiresIn: 3599 });
    const body = new URLSearchParams(fetchMock.mock.calls[0][1].body);
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code")).toBe("the-code");
    expect(body.get("client_secret")).toBe("shh");
  });

  it("refreshes an access token from the refresh token", async () => {
    fetchMock.mockResolvedValue(json({ access_token: "fresh", expires_in: 3599 }));
    expect((await refreshAccessToken(client, "rt")).accessToken).toBe("fresh");
    expect(new URLSearchParams(fetchMock.mock.calls[0][1].body).get("grant_type")).toBe("refresh_token");
  });

  it("treats invalid_grant as access that has been revoked, so the admin is told to reconnect", async () => {
    fetchMock.mockResolvedValue(json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 400));
    await expect(refreshAccessToken(client, "rt")).rejects.toBeInstanceOf(DriveAuthError);
  });

  it("reports other failures with Google's reason", async () => {
    fetchMock.mockResolvedValue(json({ error: "invalid_client", error_description: "The OAuth client was not found." }, 401));
    await expect(exchangeCode(client, "c")).rejects.toThrow(/OAuth client was not found|reconnect/i);
  });
});

describe("folders and uploads", () => {
  it("creates a folder", async () => {
    fetchMock.mockResolvedValue(json({ id: "folder-1" }));
    expect(await createFolder("at", "Ala Eh Backups")).toBe("folder-1");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ name: "Ala Eh Backups", mimeType: "application/vnd.google-apps.folder" });
  });

  it("uploads in two steps: open a resumable session, then send the bytes to the address Google returns", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 200, headers: { location: "https://upload.example/session-1" } }))
      .mockResolvedValueOnce(json({ id: "file-9" }));
    const id = await uploadFile("at", { name: "backup.sql.gz", parentId: "folder-1", mimeType: "application/gzip", size: 5, body: Buffer.from("hello") });
    expect(id).toBe("file-9");

    const [startUrl, start] = fetchMock.mock.calls[0];
    expect(String(startUrl)).toContain("uploadType=resumable");
    expect(JSON.parse(start.body)).toEqual({ name: "backup.sql.gz", parents: ["folder-1"] });
    expect(start.headers["X-Upload-Content-Length"]).toBe("5");

    const [putUrl, put] = fetchMock.mock.calls[1];
    expect(putUrl).toBe("https://upload.example/session-1");
    expect(put.method).toBe("PUT");
    expect(put.headers["Content-Length"]).toBe("5");
  });

  it("fails clearly if Google gives no upload address", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 200 }));
    await expect(uploadFile("at", { name: "x", parentId: "f", mimeType: "text/csv", size: 1, body: Buffer.from("x") })).rejects.toBeInstanceOf(DriveApiError);
  });

  it("reports a rejected upload with its status", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 200, headers: { location: "https://upload.example/s" } }))
      .mockResolvedValueOnce(json({ error: { message: "Quota exceeded" } }, 403));
    await expect(uploadFile("at", { name: "x", parentId: "f", mimeType: "text/csv", size: 1, body: Buffer.from("x") })).rejects.toThrow(/403.*Quota exceeded/);
  });
});

describe("when Google is unwell", () => {
  const down = () => fetchMock.mockImplementation(async () => json({ error: { message: "backend error" } }, 503));

  it("tries a read again after a passing failure", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValueOnce(json({}, 503)).mockResolvedValueOnce(json({ files: [] }));
    expect(await listFolder("at", "f")).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it("never repeats what would leave a duplicate or cannot be sent twice", async () => {
    down();
    await expect(createFolder("at", "X")).rejects.toThrow(/503/);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 200, headers: { location: "https://upload.example/s" } })).mockResolvedValueOnce(json({}, 503));
    await expect(uploadFile("at", { name: "x", parentId: "f", mimeType: "text/csv", size: 1, body: Buffer.from("x") })).rejects.toThrow(/503/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not repeat a refusal", async () => {
    fetchMock.mockResolvedValue(json({ error: { message: "no" } }, 403));
    await expect(listFolder("at", "f")).rejects.toThrow(/403/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("gives every call a time limit, a longer one for a big file", async () => {
    fetchMock.mockResolvedValue(json({ files: [] }));
    await listFolder("at", "f");
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect(uploadTimeoutMs(300_000_000)).toBeGreaterThan(90 * 60_000);
  });

  it("says plainly that Google took too long or could not be reached", async () => {
    fetchMock.mockRejectedValue(new DOMException("timed out", "TimeoutError"));
    await expect(listFolder("at", "f")).rejects.toThrow("Google Drive took too long to answer.");
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    await expect(listFolder("at", "f")).rejects.toThrow("Google Drive could not be reached.");
  });

  it("stops asking for a while after five failed calls in a row", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    down();
    for (let i = 0; i < 5; i++) await expect(createFolder("at", "X")).rejects.toThrow(/503/);
    await expect(createFolder("at", "X")).rejects.toThrow(/not responding right now/);
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
});

describe("listFolder and trashFile", () => {
  it("lists a folder across pages, newest first, never including the trash", async () => {
    fetchMock
      .mockResolvedValueOnce(json({ files: [{ id: "a", name: "new", createdTime: "2026-10-22T00:00:00Z" }], nextPageToken: "p2" }))
      .mockResolvedValueOnce(json({ files: [{ id: "b", name: "old", createdTime: "2026-10-01T00:00:00Z" }] }));
    expect((await listFolder("at", "folder-1")).map((f) => f.id)).toEqual(["a", "b"]);
    const firstUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(firstUrl.searchParams.get("q")).toBe("'folder-1' in parents and trashed = false");
    expect(firstUrl.searchParams.get("orderBy")).toBe("createdTime desc");
    expect(new URL(String(fetchMock.mock.calls[1][0])).searchParams.get("pageToken")).toBe("p2");
  });

  it("trashes a file rather than deleting it outright", async () => {
    fetchMock.mockResolvedValue(json({}));
    await trashFile("at", "file-1");
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/files/file-1");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ trashed: true });
  });
});

describe("folder lookup and rename", () => {
  it("looks for a folder by exact name, not in the trash, oldest first", async () => {
    fetchMock.mockResolvedValue(json({ files: [{ id: "a", name: "Ala Eh Stock Monitoring - Reports", trashed: false }] }));
    const found = await findFolders("tok", "Ala Eh Stock Monitoring - Reports");
    expect(found).toEqual([{ id: "a", name: "Ala Eh Stock Monitoring - Reports", trashed: false }]);
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.searchParams.get("q")).toBe(
      "name = 'Ala Eh Stock Monitoring - Reports' and mimeType = 'application/vnd.google-apps.folder' and trashed = false",
    );
    expect(url.searchParams.get("orderBy")).toBe("createdTime");
  });

  it("can be limited to one parent folder", async () => {
    fetchMock.mockResolvedValue(json({ files: [] }));
    await findFolders("tok", "2026", "parent-1");
    expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get("q")).toContain("'parent-1' in parents");
  });

  it("escapes quotes and backslashes so a name can never change the query", async () => {
    fetchMock.mockResolvedValue(json({ files: [] }));
    const BS = String.fromCharCode(92);
    const Q = "'";
    // O'Brien\ ' or name != 'y   ->   each quote and backslash gets a backslash in front
    await findFolders("tok", `O${Q}Brien${BS} ${Q} or name != ${Q}y`);
    const q = new URL(fetchMock.mock.calls[0][0]).searchParams.get("q")!;
    expect(q).toContain(`name = ${Q}O${BS}${Q}Brien${BS}${BS} ${BS}${Q} or name != ${BS}${Q}y${Q}`);
  });

  it("reads a folder, and says null - not an error - when Google no longer knows it", async () => {
    fetchMock.mockResolvedValueOnce(json({ id: "f", name: "X", trashed: false }));
    expect(await getFolder("tok", "f")).toEqual({ id: "f", name: "X", trashed: false });
    fetchMock.mockResolvedValueOnce(json({ error: { message: "File not found" } }, 404));
    expect(await getFolder("tok", "gone")).toBeNull();
    fetchMock.mockImplementation(async () => json({ error: { message: "boom" } }, 500));
    await expect(getFolder("tok", "f")).rejects.toBeInstanceOf(DriveApiError);
  });

  it("renames in place with a PATCH of just the name", async () => {
    fetchMock.mockResolvedValue(json({ id: "f" }));
    await renameFolder("tok", "f", "Ala Eh Stock Monitoring - Backups");
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/files/f");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ name: "Ala Eh Stock Monitoring - Backups" });
  });

  it("reports a failed rename", async () => {
    fetchMock.mockResolvedValue(json({ error: { message: "Insufficient permissions" } }, 403));
    await expect(renameFolder("tok", "f", "X")).rejects.toThrow(/Renaming the Drive folder failed \(403\)/);
  });
});
