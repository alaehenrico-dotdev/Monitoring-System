import { noteOwnWrite } from "../utils/tabBadges";
import { beginActivity } from "../utils/activity";

export const API_URL = import.meta.env.VITE_API_URL ?? "/api";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const TOKEN_KEY = "ala-eh-token";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

/// What a session token says about itself (its user id and expiry). Read only to
/// decide what to show: the server is what checks it. Null if it is not a JWT.
export function tokenPayload(token: string | null): { id?: unknown; exp?: unknown } | null {
  const payload = token?.split(".")[1];
  if (!payload) return null;
  try {
    return JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as { id?: unknown; exp?: unknown };
  } catch {
    return null;
  }
}

export function getWsUrl(): string {
  const apiOrigin = new URL(API_URL, window.location.href);
  const wsProtocol = apiOrigin.protocol === "https:" ? "wss:" : "ws:";
  return `${wsProtocol}//${apiOrigin.host}/ws`;
}

let onUnauthorized: (() => void) | null = null;

export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorized = fn;
}

// Reads fail fast so a dead server surfaces quickly. Writes get longer: an
// abort doesn't stop the server committing, so cutting a slow-but-successful
// save at 4s shows "failed" for data that was in fact written (and invites a
// duplicate retry). Wipes/publishes touch many rows and get the longest.
const READ_TIMEOUT_MS = 4_000;
const WRITE_TIMEOUT_MS = 30_000;
const BULK_TIMEOUT_MS = 120_000;
const BULK_PATH = /^\/(data-reset\/|manual-counts\/publish|import-batches|day-closures\/finish-through|month-closures\/)/;

function timeoutFor(path: string, method: string | undefined): number {
  if (BULK_PATH.test(path)) return BULK_TIMEOUT_MS;
  return !method || method === "GET" ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS;
}

/// Saves go through the server's retry-safe routes (see the API's
/// middleware/idempotency.ts). Each save sends an Idempotency-Key; if the
/// attempt fails in a way where the server may still have committed it (a
/// timeout, a dropped connection, a 5xx), the identical retry reuses the same
/// key, so the server replays the first result instead of saving twice.
const IDEMPOTENT_PATH = /^\/(online-stock|offline-stock|manual-counts|products|count-submissions|import-batches|report-history|day-closures|month-closures|pending-releases|role-entries|corrections|extra-labels|order-templates)(\/|$|\?)/;
const retryKeys = new Map<string, string>();
const MAX_RETRY_KEYS = 100;

function newKey(): string {
  // randomUUID only exists in secure contexts; the app is also served over
  // plain http on the LAN.
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/// A read is asked once more after a short wait when the failure is the passing kind: the
/// connection dropped, or the server was restarting (a deploy). Only reads - a save has its own
/// rules (above) and is repeated by the person. A timeout is not repeated: they have waited enough.
const READ_RETRY_AFTER_MS = 400;
function isPassing(err: unknown): boolean {
  if (err instanceof ApiError) return err.status === 502 || err.status === 503 || err.status === 504;
  return err instanceof TypeError && err.cause === undefined && navigator.onLine !== false;
}

/// Every API call goes through here, so the header seal's loading beam (utils/activity.ts)
/// knows when the system is saving or loading - and when a request is taking long.
async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (options.method && options.method !== "GET") noteOwnWrite();
  const end = beginActivity();
  try {
    return await send<T>(path, options).catch(async (err: unknown) => {
      if (options.method !== "GET" || !isPassing(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, READ_RETRY_AFTER_MS));
      return send<T>(path, options);
    });
  } finally {
    end();
  }
}

async function send<T>(path: string, options: RequestInit): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  let retrySig: string | null = null;
  if (options.method && options.method !== "GET" && IDEMPOTENT_PATH.test(path) && typeof options.body === "string") {
    retrySig = `${options.method} ${path} ${options.body}`;
    // A caller that must stay retry-safe across a page reload gives its own key.
    const key = headers["Idempotency-Key"] ?? retryKeys.get(retrySig) ?? newKey();
    retryKeys.delete(retrySig);
    retryKeys.set(retrySig, key); // most recent last
    if (retryKeys.size > MAX_RETRY_KEYS) retryKeys.delete(retryKeys.keys().next().value as string);
    headers["Idempotency-Key"] = key;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutFor(path, options.method));
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...options,
      headers,
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      const timeoutError = new TypeError("Request timed out");
      (timeoutError as TypeError & { cause?: unknown }).cause = error;
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    const body = await response
      .json()
      .catch(() => ({ error: response.statusText }));
    // A wrong password on the login form (or the re-login dialog) is also a
    // 401, but it isn't an expired session - it must not clear the token or
    // trip the global handler.
    //
    // Only act if the token is still the one this request was sent with. A
    // slow request from before a re-login can come back 401 after the new
    // token is stored; clearing it then would sign the user straight back out.
    if (response.status === 401 && !path.startsWith("/auth/login") && getToken() === token) {
      setToken(null);
      onUnauthorized?.();
    }
    // A 4xx is a definite "no" - the retry is a fresh attempt. A 5xx may have
    // committed, so its key is kept for the retry. So is a 409's: it can mean "the first
    // attempt is still running", and a new key would then save twice. (For any other 409 the
    // server has already released the key, so reusing it runs the save normally.)
    if (retrySig && response.status < 500 && response.status !== 409) retryKeys.delete(retrySig);
    throw new ApiError(response.status, body.error ?? "Request failed");
  }
  if (retrySig) retryKeys.delete(retrySig);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export const http = {
  get: <T>(path: string) => request<T>(path, { method: "GET" }),
  post: <T>(path: string, body?: unknown, idempotencyKey?: string) =>
    request<T>(path, {
      method: "POST",
      body: JSON.stringify(body),
      ...(idempotencyKey ? { headers: { "Idempotency-Key": idempotencyKey } } : {}),
    }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PUT", body: JSON.stringify(body) }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PATCH", body: JSON.stringify(body) }),
  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
};
