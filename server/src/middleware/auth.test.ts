import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
import { HttpError } from "../utils/HttpError";

vi.mock("../utils/jwt", () => ({
  verifyToken: vi.fn(),
}));
vi.mock("../repositories/userRepository", () => ({
  userRepository: {
    findStatus: vi.fn(),
  },
}));
// Bypass the real TTL cache (a module-level singleton) so each test's
// findStatus mock actually gets hit instead of a prior test's cached result.
vi.mock("../lib/cache", () => ({
  getOrSet: vi.fn((_key: string, _ttlMs: number, fetcher: () => unknown) => fetcher()),
  invalidate: vi.fn(),
}));

import { verifyToken } from "../utils/jwt";
import { userRepository } from "../repositories/userRepository";
import { getOrSet, invalidate } from "../lib/cache";
import { auditorMayCall, authenticate, movementRoleMayCall } from "./auth";

const decodedUser = { id: 1, username: "alice", name: "Alice", role: "SUPERVISOR_ADMIN" as const };

function makeReq(header?: string): Request {
  return { headers: { authorization: header } } as unknown as Request;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("authenticate", () => {
  it("attaches req.user (with the DB's current role) when the token is valid and the user is active", async () => {
    vi.mocked(verifyToken).mockReturnValue(decodedUser);
    vi.mocked(userRepository.findStatus).mockResolvedValue({ isActive: true, role: "SUPERVISOR_ADMIN", tokenVersion: 0 } as never);

    const req = makeReq("Bearer good-token");
    const next = vi.fn();
    authenticate(req, {} as Response, next as NextFunction);

    await vi.waitFor(() => expect(next).toHaveBeenCalled());
    expect(next).toHaveBeenCalledWith();
    expect(req.user).toEqual(decodedUser);
  });

  it("rejects a token issued before the account's credentials were reset", async () => {
    vi.mocked(verifyToken).mockReturnValue({ ...decodedUser, tv: 0 });
    vi.mocked(userRepository.findStatus).mockResolvedValue({ isActive: true, role: "SUPERVISOR_ADMIN", tokenVersion: 1 } as never);

    const next = vi.fn();
    authenticate(makeReq("Bearer old-token"), {} as Response, next as NextFunction);

    await vi.waitFor(() => expect(next).toHaveBeenCalled());
    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(401);
  });

  it("accepts a token carrying the current version, and a legacy token (no tv) while the version is still 0", async () => {
    vi.mocked(userRepository.findStatus).mockResolvedValue({ isActive: true, role: "SUPERVISOR_ADMIN", tokenVersion: 2 } as never);
    vi.mocked(verifyToken).mockReturnValue({ ...decodedUser, tv: 2 });
    const nextCurrent = vi.fn();
    authenticate(makeReq("Bearer t"), {} as Response, nextCurrent as NextFunction);
    await vi.waitFor(() => expect(nextCurrent).toHaveBeenCalled());
    expect(nextCurrent).toHaveBeenCalledWith();

    vi.mocked(userRepository.findStatus).mockResolvedValue({ isActive: true, role: "SUPERVISOR_ADMIN", tokenVersion: 0 } as never);
    vi.mocked(verifyToken).mockReturnValue(decodedUser);
    const nextLegacy = vi.fn();
    authenticate(makeReq("Bearer t"), {} as Response, nextLegacy as NextFunction);
    await vi.waitFor(() => expect(nextLegacy).toHaveBeenCalled());
    expect(nextLegacy).toHaveBeenCalledWith();
  });

  it("rejects with 401 when the user's account has since been deactivated", async () => {
    vi.mocked(verifyToken).mockReturnValue(decodedUser);
    vi.mocked(userRepository.findStatus).mockResolvedValue({ isActive: false, role: "SUPERVISOR_ADMIN" } as never);

    const req = makeReq("Bearer good-token");
    const next = vi.fn();
    authenticate(req, {} as Response, next as NextFunction);

    await vi.waitFor(() => expect(next).toHaveBeenCalled());
    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(401);
  });

  it("rejects with 401 when the user has since been deleted", async () => {
    vi.mocked(verifyToken).mockReturnValue(decodedUser);
    vi.mocked(userRepository.findStatus).mockResolvedValue(null);

    const req = makeReq("Bearer good-token");
    const next = vi.fn();
    authenticate(req, {} as Response, next as NextFunction);

    await vi.waitFor(() => expect(next).toHaveBeenCalled());
    expect(next.mock.calls[0][0]).toBeInstanceOf(HttpError);
  });

  it("rejects with 401 without hitting the DB when the Authorization header is missing", async () => {
    const req = makeReq(undefined);
    const next = vi.fn();
    authenticate(req, {} as Response, next as NextFunction);

    await vi.waitFor(() => expect(next).toHaveBeenCalled());
    expect(next.mock.calls[0][0]).toBeInstanceOf(HttpError);
    expect(userRepository.findStatus).not.toHaveBeenCalled();
  });

  it("rejects with 401 when the token itself fails to verify", async () => {
    vi.mocked(verifyToken).mockImplementation(() => {
      throw new Error("jwt malformed");
    });

    const req = makeReq("Bearer bad-token");
    const next = vi.fn();
    authenticate(req, {} as Response, next as NextFunction);

    await vi.waitFor(() => expect(next).toHaveBeenCalled());
    expect(next.mock.calls[0][0]).toBeInstanceOf(HttpError);
    expect(userRepository.findStatus).not.toHaveBeenCalled();
  });
});

describe("authenticate - password change required", () => {
  function reqFor(url: string): Request {
    return { headers: { authorization: "Bearer t" }, originalUrl: url } as unknown as Request;
  }
  async function run(url: string) {
    vi.mocked(verifyToken).mockReturnValue(decodedUser);
    vi.mocked(userRepository.findStatus).mockResolvedValue({ isActive: true, role: "SUPERVISOR_ADMIN", tokenVersion: 0, mustChangePassword: true } as never);
    const next = vi.fn();
    authenticate(reqFor(url), {} as Response, next as NextFunction);
    await vi.waitFor(() => expect(next).toHaveBeenCalled());
    return next.mock.calls[0][0];
  }

  it("lets the person look themselves up and change the password", async () => {
    expect(await run("/api/auth/me")).toBeUndefined();
    expect(await run("/api/auth/change-password")).toBeUndefined();
    expect(await run("/api/auth/me?x=1")).toBeUndefined();
  });

  it("blocks everything else, including backups and user admin, until it is changed", async () => {
    for (const url of ["/api/products", "/api/backup/download", "/api/users", "/api/auth/mfa/setup", "/api/auth/me/../users"]) {
      const err = await run(url);
      expect(err, url).toBeInstanceOf(HttpError);
      expect(err.status).toBe(403);
    }
  });
});

describe("authenticate - cache gone stale behind the database", () => {
  function reqFor(): Request {
    return { headers: { authorization: "Bearer t" }, originalUrl: "/api/products" } as unknown as Request;
  }

  it("re-checks the database when the token is NEWER than the cached account status", async () => {
    // The cache still holds version 0; the account was reset from the command line (version 2)
    // and the person has just signed in again with a version-2 token.
    vi.mocked(verifyToken).mockReturnValue({ ...decodedUser, tv: 2 });
    vi.mocked(getOrSet).mockResolvedValueOnce({ isActive: true, role: "SUPERVISOR_ADMIN", tokenVersion: 0, mustChangePassword: false } as never);
    vi.mocked(userRepository.findStatus).mockResolvedValue({ isActive: true, role: "SUPERVISOR_ADMIN", tokenVersion: 2, mustChangePassword: false } as never);

    const req = reqFor();
    const next = vi.fn();
    authenticate(req, {} as Response, next as NextFunction);

    await vi.waitFor(() => expect(next).toHaveBeenCalled());
    expect(next).toHaveBeenCalledWith();
    expect(invalidate).toHaveBeenCalledWith("user-status:1");
    expect(req.user).toBeDefined();
  });

  it("still turns away a token OLDER than the account (the normal revoked-session case), without a second lookup", async () => {
    vi.mocked(verifyToken).mockReturnValue({ ...decodedUser, tv: 0 });
    vi.mocked(userRepository.findStatus).mockResolvedValue({ isActive: true, role: "SUPERVISOR_ADMIN", tokenVersion: 2, mustChangePassword: false } as never);

    const next = vi.fn();
    authenticate(reqFor(), {} as Response, next as NextFunction);

    await vi.waitFor(() => expect(next).toHaveBeenCalled());
    expect(next.mock.calls[0][0]).toMatchObject({ status: 401 });
    expect(invalidate).not.toHaveBeenCalled();
  });
});

describe("auditor accounts", () => {
  const auditor = { id: 7, username: "counter", name: "Counter", role: "AUDITOR" as const };
  const callAs = async (method: string, originalUrl: string) => {
    vi.mocked(verifyToken).mockReturnValue(auditor);
    vi.mocked(userRepository.findStatus).mockResolvedValue({ isActive: true, role: "AUDITOR", tokenVersion: 0, mustChangePassword: false } as never);
    const req = { headers: { authorization: "Bearer t" }, method, originalUrl } as unknown as Request;
    const next = vi.fn();
    authenticate(req, {} as Response, next as NextFunction);
    await vi.waitFor(() => expect(next).toHaveBeenCalled());
    return next.mock.calls[0][0];
  };

  it("lets an auditor read the product list and use their own account", async () => {
    expect(await callAs("GET", "/api/products")).toBeUndefined();
    expect(await callAs("GET", "/api/products?includeInactive=false")).toBeUndefined();
    expect(await callAs("GET", "/api/auth/me")).toBeUndefined();
    expect(await callAs("POST", "/api/auth/change-password")).toBeUndefined();
  });

  it("refuses everything that could show a system figure, a variance or another user's work", async () => {
    for (const [method, url] of [
      ["GET", "/api/manual-counts?date=2026-11-21"],
      ["GET", "/api/manual-counts/variance-report"],
      ["GET", "/api/manual-counts/snapshots/3"],
      ["GET", "/api/total-stocks"],
      ["GET", "/api/online-stock"],
      ["PUT", "/api/manual-counts/5"],
      ["POST", "/api/products"],
    ] as const) {
      const err = await callAs(method, url);
      expect(err, `${method} ${url}`).toBeInstanceOf(HttpError);
      expect(err.status).toBe(403);
    }
  });
});

describe("auditorMayCall", () => {
  it("ignores a trailing slash and the query string, and never allows a look-alike path", () => {
    expect(auditorMayCall("GET", "/api/products/")).toBe(true);
    expect(auditorMayCall("GET", "/api/products/12")).toBe(false);
    expect(auditorMayCall("GET", "/api/products-export")).toBe(false);
    expect(auditorMayCall("GET", "/api/app-settings/entry-rules")).toBe(false);
    expect(auditorMayCall("GET", "/api/app-settings/shift-mode")).toBe(true);
    expect(auditorMayCall("DELETE", "/api/products")).toBe(false);
  });
});

describe("auditor access to their own count submission", () => {
  it("reaches only /count-submissions/mine (any method), never the admin side of it", () => {
    expect(auditorMayCall("GET", "/api/count-submissions/mine?date=2026-11-21&shift=NIGHT")).toBe(true);
    expect(auditorMayCall("PUT", "/api/count-submissions/mine/lines")).toBe(true);
    expect(auditorMayCall("POST", "/api/count-submissions/mine/submit")).toBe(true);
    expect(auditorMayCall("GET", "/api/count-submissions?date=2026-11-21&shift=NIGHT")).toBe(false);
    expect(auditorMayCall("POST", "/api/count-submissions/reopen")).toBe(false);
    expect(auditorMayCall("GET", "/api/count-submissions/mine-other")).toBe(false);
    expect(auditorMayCall("GET", "/api/count-submissions/minefield/x")).toBe(false);
  });
});

describe("movement-role accounts (Production, Receiving, Delivery Out)", () => {
  const callAs = async (role: "PRODUCTION" | "RECEIVING" | "DELIVERY_OUT", method: string, originalUrl: string) => {
    vi.mocked(verifyToken).mockReturnValue({ id: 9, username: "x", name: "X", role });
    vi.mocked(userRepository.findStatus).mockResolvedValue({ isActive: true, role, tokenVersion: 0, mustChangePassword: false } as never);
    const req = { headers: { authorization: "Bearer t" }, method, originalUrl } as unknown as Request;
    const next = vi.fn();
    authenticate(req, {} as Response, next as NextFunction);
    await vi.waitFor(() => expect(next).toHaveBeenCalled());
    return next.mock.calls[0][0];
  };

  it("lets each role sign in state, change its password and load the app shell", async () => {
    for (const role of ["PRODUCTION", "RECEIVING", "DELIVERY_OUT"] as const) {
      expect(await callAs(role, "GET", "/api/auth/me")).toBeUndefined();
      expect(await callAs(role, "POST", "/api/auth/change-password")).toBeUndefined();
      expect(await callAs(role, "GET", "/api/app-settings/shift-mode")).toBeUndefined();
      expect(await callAs(role, "GET", "/api/products")).toBeUndefined();
    }
  });

  it("refuses every data route, including the ones that only require a login", async () => {
    for (const role of ["PRODUCTION", "RECEIVING", "DELIVERY_OUT"] as const) {
      for (const [method, url] of [
        // Production alone may read the consolidated list (its Critical Stocks tab).
        ...(role === "PRODUCTION" ? [] : ([["GET", "/api/total-stocks"]] as const)),
        ["GET", "/api/online-stock"],
        ["PUT", "/api/online-stock/1"],
        ["GET", "/api/manual-counts/variance-report"],
        ["GET", "/api/pending-releases"],
        ["POST", "/api/products"],
      ] as const) {
        const err = await callAs(role, method, url);
        expect(err, `${role} ${method} ${url}`).toBeInstanceOf(HttpError);
        expect(err.status).toBe(403);
      }
    }
  });
});

describe("movementRoleMayCall: each role's own endpoints", () => {
  it("gives Production its entry endpoints and nobody else's", () => {
    expect(movementRoleMayCall("PRODUCTION", "POST", "/api/role-entries")).toBe(true);
    expect(movementRoleMayCall("PRODUCTION", "GET", "/api/role-entries/mine?date=2026-11-28&shift=NIGHT")).toBe(true);
    expect(movementRoleMayCall("PRODUCTION", "GET", "/api/role-entries-export")).toBe(false);
    expect(movementRoleMayCall("PRODUCTION", "GET", "/api/total-stocks?date=2026-11-28")).toBe(true);
    expect(movementRoleMayCall("PRODUCTION", "GET", "/api/total-stocks/daily-out")).toBe(false);
    expect(movementRoleMayCall("PRODUCTION", "POST", "/api/total-stocks")).toBe(false);
    expect(movementRoleMayCall("RECEIVING", "GET", "/api/total-stocks")).toBe(false);
    expect(movementRoleMayCall("RECEIVING", "POST", "/api/role-entries")).toBe(false);
    expect(movementRoleMayCall("DELIVERY_OUT", "GET", "/api/role-entries/mine")).toBe(false);
  });
});
