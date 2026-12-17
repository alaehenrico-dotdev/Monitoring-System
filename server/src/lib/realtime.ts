import { getOrSet, invalidatePrefix } from "./cache";
import type { Server as HttpServer } from "http";
import { WebSocket, WebSocketServer } from "ws";
import { verifyToken } from "../utils/jwt";
import { userRepository } from "../repositories/userRepository";
import { isSessionActive } from "../services/session.service";

/**
 * Single shared realtime broadcast channel (same "one shared instance" shape
 * as lib/prisma.ts), so every write-service can tell every connected client
 * "something changed, go refetch" without owning any socket/connection logic
 * itself.
 *
 * The browser WebSocket API can't set an Authorization header, and this
 * codebase's only auth precedent is that header (middleware/auth.ts) - rather
 * than inventing a query-string token (which proxy logs and any
 * access log would then capture), a connection is accepted un-authenticated
 * and must send `{"type":"auth","token":"<jwt>"}` as its first message within
 * AUTH_TIMEOUT_MS or it's closed. Only authenticated sockets receive
 * broadcasts.
 */
const AUTH_TIMEOUT_MS = 5000;

/// Which tabs each kind of change touches (client/src/config/navigation.ts paths).
/// Every scoped change also touches the admin's Change Log.
const LOG = "/change-log";
const STOCK_VIEWS = ["/total-stocks", "/critical-stocks", "/dashboard", "/daily-report", LOG];
export const SCOPES = {
  online: ["/online", ...STOCK_VIEWS],
  offline: ["/offline", ...STOCK_VIEWS],
  audit: ["/manual-count", "/variance-report", "/variance-ledger", "/total-stocks", "/critical-stocks", LOG],
  corrections: ["/corrections", "/admin-queue", LOG],
  adminQueue: ["/admin-queue", LOG],
  awaitingRelease: ["/awaiting-release", LOG],
  roleEntry: ["/daily-out", LOG],
  products: ["/products", ...STOCK_VIEWS],
} as const;
const HEARTBEAT_INTERVAL_MS = 30000;

const authenticatedClients = new Set<WebSocket>();
/// Who each authenticated socket belongs to, so a notice can go to admins only.
const roleOf = new WeakMap<WebSocket, string>();
/// The account and token version a socket signed in with, re-checked on every heartbeat.
const identityOf = new WeakMap<WebSocket, { id: number; tv: number; sid?: string }>();

/// A token's signature only proves it was issued once. Whether it may still be used is
/// decided here, the same way middleware/auth.ts decides it for HTTP requests (and from the
/// same 30-second cache, which deactivation, resets and "sign out everywhere" invalidate):
/// the account must be active, still on the token version the socket signed in with, and
/// not waiting on a forced password change. The role is the account's CURRENT one.
async function liveRole(id: number, tv: number): Promise<string | null> {
  const status = await getOrSet(`user-status:${id}`, 30_000, () => userRepository.findStatus(id));
  if (!status || !status.isActive || status.tokenVersion !== tv || status.mustChangePassword) return null;
  return status.role;
}

/// Drops every socket whose account was signed out, deactivated or reset since it connected
/// (and refreshes the role of the rest). Runs on every heartbeat; one lookup per distinct
/// account, from the shared 30-second status cache.
export async function revalidateClients(): Promise<void> {
  await Promise.all(
    [...authenticatedClients].map(async (ws) => {
      const who = identityOf.get(ws);
      if (!who) return;
      try {
        const role = await liveRole(who.id, who.tv);
        // A device signed out from Settings loses its live connection too, not just its API access.
        if (role && who.sid && !(await isSessionActive(who.sid, who.id))) ws.close(4001, "Session ended");
        else if (role) roleOf.set(ws, role);
        else ws.close(4001, "Session ended");
      } catch {
        // A database blip must not disconnect everyone: keep the socket, check again next beat.
      }
    }),
  );
}

export function attachRealtime(server: HttpServer): void {
  const wss = // maxPayload: the only thing a client ever sends is a tiny auth message,
  // so don't accept the 100 MiB ws default from an unauthenticated peer.
  new WebSocketServer({ noServer: true, maxPayload: 4096 });

  server.on("upgrade", (req, socket, head) => {
    if (!req.url || !req.url.startsWith("/ws")) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  wss.on("connection", (ws: WebSocket) => {
    // Without an "error" listener, a malformed frame from any peer (even an
    // unauthenticated one) is an uncaught exception, which server.ts turns
    // into a full process shutdown.
    ws.on("error", () => ws.terminate());

    const authTimer = setTimeout(() => {
      ws.close(4001, "Auth timeout");
    }, AUTH_TIMEOUT_MS);

    ws.once("message", (raw) => {
      clearTimeout(authTimer);
      void (async () => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg?.type !== "auth" || typeof msg.token !== "string") {
            throw new Error("Expected an auth message");
          }
          const user = verifyToken(msg.token);
          const tv = user.tv ?? 0;
          const role = await liveRole(user.id, tv);
          if (!role) throw new Error("Account is no longer allowed to connect");
          if (user.sid && !(await isSessionActive(user.sid, user.id))) throw new Error("Session ended");
          // The socket may have closed while the account was being looked up.
          if (ws.readyState !== WebSocket.OPEN) return;
          roleOf.set(ws, role);
          identityOf.set(ws, { id: user.id, tv, sid: user.sid });
          authenticatedClients.add(ws);
        } catch {
          ws.close(4001, "Unauthorized");
        }
      })();
    });

    ws.on("close", () => {
      clearTimeout(authTimer);
      authenticatedClients.delete(ws);
    });
  });

  // Standard ws dead-connection reaping (ping/pong) - Caddy and other
  // proxies in front of this server commonly drop idle connections without
  // ever sending a close frame, so a missed pong is the only signal.
  const heartbeat = setInterval(() => {
    void revalidateClients();
    for (const ws of authenticatedClients) {

      if ((ws as WebSocket & { isAlive?: boolean }).isAlive === false) {
        ws.terminate();
        continue;
      }
      (ws as WebSocket & { isAlive?: boolean }).isAlive = false;
      ws.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);
  wss.on("connection", (ws: WebSocket) => {
    (ws as WebSocket & { isAlive?: boolean }).isAlive = true;
    ws.on("pong", () => {
      (ws as WebSocket & { isAlive?: boolean }).isAlive = true;
    });
  });

  wss.on("close", () => clearInterval(heartbeat));
}

/// Called after every committed data change (saves, publish, reset, restore).
/// Also drops the dashboard's cached days-of-stock aggregate: it is a 60s
/// cache over the stock tables, so without this a reset (or any save) left it
/// showing the previous data for up to a minute while every other card was
/// already correct.
/// `scopes` names the pages (tab paths) whose data this change touched, so other
/// people's tab strips can show a "something new" dot on exactly those tabs. A
/// change with no scopes just refreshes pages quietly, with no dot.
export function broadcastRealtimeEvent(scopes?: readonly string[]): void {
  invalidatePrefix("days-of-stock:");
  const message = JSON.stringify({ type: "data-changed", at: new Date().toISOString(), ...(scopes?.length ? { scopes } : {}) });
  for (const ws of authenticatedClients) {
    if (ws.readyState === WebSocket.OPEN) ws.send(message);
  }
}

export interface Notice {
  level: "success" | "error" | "info";
  message: string;
}

/// A short message every connected person of the given roles sees as a toast
/// (e.g. "Backup saved to Google Drive") - for things the server did on its own,
/// which nobody is waiting on a response for. Everyone signed in when `roles` is
/// left out. Best effort: it only reaches sockets that are open right now.
export function broadcastNotice(notice: Notice, roles?: readonly string[]): void {
  const message = JSON.stringify({ type: "notice", ...notice, at: new Date().toISOString() });
  for (const ws of authenticatedClients) {
    if (ws.readyState !== WebSocket.OPEN) continue;
    if (roles && !roles.includes(roleOf.get(ws) ?? "")) continue;
    // A socket that dies between the check and the send must not stop the others
    // being told - or fail the backup or report save that is announcing itself.
    try {
      ws.send(message);
    } catch {
      ws.terminate();
    }
  }
}

export function closeRealtime(): void {
  for (const ws of authenticatedClients) ws.close(1001, "Server shutting down");
  authenticatedClients.clear();
}
