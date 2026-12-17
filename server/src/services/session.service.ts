import { randomUUID } from "node:crypto";
import { sessionRepository } from "../repositories/sessionRepository";
import { getOrSet, invalidate } from "../lib/cache";
import { deviceLabel } from "../utils/deviceLabel";
import { HttpError } from "../utils/HttpError";
import { logSystemEvent } from "./changeLog.service";

/// Who is signing in and from what: taken from the request, stored as a readable label.
export interface SessionContext {
  ip?: string;
  userAgent?: string;
}


/// How long a "still valid?" answer is trusted. Revoking from this process clears it at once;
/// the wait only matters if something else ended the session.
const ACTIVE_TTL_MS = 15_000;
/// A device that keeps working is only written down this often.
const TOUCH_EVERY_MS = 5 * 60_000;
const lastTouched = new Map<string, number>();

const cacheKey = (id: string) => `session:${id}`;

/// Records a sign-in and returns the id the session token will carry. Best effort: if the table
/// cannot be written (a deploy where the migration has not run yet, a database blip) the person is
/// still signed in - the device just is not listed - rather than locked out of the system.
export async function createSession(userId: number, remember: boolean, lifetimeMs: number, ctx: SessionContext = {}): Promise<string | undefined> {
  try {
    const id = randomUUID();
    await sessionRepository.create({
      id,
      userId,
      device: deviceLabel(ctx.userAgent),
      ip: ctx.ip ? ctx.ip.slice(0, 64) : null,
      remembered: remember,
      expiresAt: new Date(Date.now() + lifetimeMs),
    });
    void sessionRepository.pruneFinished(userId).catch(() => undefined);
    return id;
  } catch (err) {
    console.error("Could not record the session:", err);
    return undefined;
  }
}

/// Per-request check for a token that carries a session id: still live, and the person's own.
/// A lookup that fails lets the request through (the account checks still apply) rather than
/// turning everyone away because of a database blip.
export async function isSessionActive(id: string, userId: number): Promise<boolean> {
  try {
    const row = await getOrSet(cacheKey(id), ACTIVE_TTL_MS, () => sessionRepository.findById(id));
    return !!row && row.userId === userId && row.revokedAt === null && row.expiresAt > new Date();
  } catch {
    return true;
  }
}

export function touchSession(id: string): void {
  const now = Date.now();
  if (now - (lastTouched.get(id) ?? 0) < TOUCH_EVERY_MS) return;
  lastTouched.set(id, now);
  void sessionRepository.touch(id).catch(() => lastTouched.delete(id));
}

export interface DeviceSession {
  id: string;
  device: string;
  ip: string | null;
  remembered: boolean;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
}

export async function listSessions(userId: number, currentId?: string): Promise<DeviceSession[]> {
  const rows = await sessionRepository.listActive(userId);
  return rows.map((r) => ({
    id: r.id,
    device: r.device,
    ip: r.ip,
    remembered: r.remembered,
    createdAt: r.createdAt.toISOString(),
    lastSeenAt: r.lastSeenAt.toISOString(),
    expiresAt: r.expiresAt.toISOString(),
    current: r.id === currentId,
  }));
}

/// Signs one of the person's OTHER devices out. The device being used right now signs out the
/// normal way, so a stray click here can never end the session it was clicked from.
export async function revokeSession(userId: number, id: string, currentId?: string): Promise<void> {
  if (id === currentId) throw HttpError.badRequest("This is the device you are using. Use Sign out to end this session.");
  const changed = await sessionRepository.revoke(userId, id);
  if (changed === 0) throw HttpError.notFound("That device is not signed in any more.");
  invalidate(cacheKey(id));
  lastTouched.delete(id);
  await logSystemEvent("session_revoked", {}, userId, "UPDATE");
}

/// Marks every live session of the person ended (used when all devices are signed out at once).
export async function revokeAllSessions(userId: number): Promise<void> {
  try {
    const rows = await sessionRepository.listActive(userId);
    await sessionRepository.revokeAll(userId);
    for (const r of rows) invalidate(cacheKey(r.id));
  } catch (err) {
    console.error("Could not mark the sessions ended:", err);
  }
}
