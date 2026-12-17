import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { getToken, getWsUrl } from "../api/http";
import { useAuth } from "./AuthContext";
import { notify } from "../utils/notify";
import { setConnecting } from "../utils/activity";
import { clearAllTabBadges, markTabsNew } from "../utils/tabBadges";

const BASE_RECONNECT_MS = 1000;
const MAX_RECONNECT_MS = 30000;
// A "Save All" across many cells fires many individual writes in quick
// succession - debouncing here means every page that cares gets one refetch
// per burst instead of one per cell.
const VERSION_DEBOUNCE_MS = 400;
// The longest the header beam shows "connecting" for one attempt.
const BEAM_MAX_MS = 8000;
// A tab hidden this long may have missed live updates (browsers and sleeping
// machines suspend sockets and timers), so coming back to it refetches.
const STALE_AFTER_HIDDEN_MS = 30_000;

const RealtimeContext = createContext<number>(0);

/**
 * Owns the single WebSocket connection for the whole app and republishes
 * "something changed" as a version number pages already fold into their own
 * fetch effects' dependency arrays (see useRealtimeVersion). Only connects
 * once a user is logged in and reconnects with backoff if the connection
 * drops.
 */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!user) return;

    let closedByEffect = false;
    let socket: WebSocket | null = null;
    let hasConnected = false;
    let reconnectDelay = BASE_RECONNECT_MS;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let debounceTimer: ReturnType<typeof setTimeout> | undefined;

    // The beam is for a brief (re)connect, never a permanent state: if the socket
    // cannot be opened at all (a proxy that does not forward websockets), the
    // retries carry on quietly instead of leaving the beam spinning forever.
    let beamTimer: ReturnType<typeof setTimeout> | undefined;
    function showConnecting() {
      setConnecting(true);
      clearTimeout(beamTimer);
      beamTimer = setTimeout(() => setConnecting(false), BEAM_MAX_MS);
    }

    function connect() {
      // The header seal shows a beam while the live connection is (re)connecting.
      showConnecting();
      socket = new WebSocket(getWsUrl());

      socket.onopen = () => {
        if (closedByEffect) return;
        clearTimeout(beamTimer);
        setConnecting(false);
        reconnectDelay = BASE_RECONNECT_MS;
        socket?.send(JSON.stringify({ type: "auth", token: getToken() }));
        // A disconnect may have hidden server changes while the socket was
        // down. Refetch tables as soon as it returns.
        if (hasConnected) setVersion((v) => v + 1);
        hasConnected = true;
      };

      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          // Something the server did on its own (e.g. a scheduled Drive backup).
          if (msg?.type === "notice" && typeof msg.message === "string") {
            notify({ level: msg.level === "error" || msg.level === "info" ? msg.level : "success", message: msg.message });
            return;
          }
          if (msg?.type !== "data-changed") return;
          // Light a dot on the tabs this change touched (never the page being viewed).
          if (Array.isArray(msg.scopes)) markTabsNew(msg.scopes.filter((s: unknown): s is string => typeof s === "string"), window.location.pathname);
        } catch {
          return;
        }
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => setVersion((v) => v + 1), VERSION_DEBOUNCE_MS);
      };

      socket.onclose = () => {
        if (closedByEffect) return;
        // Only a connection that was up and dropped is worth a beam; one that
        // never opened is retried silently.
        if (hasConnected) showConnecting();
        else setConnecting(false);
        reconnectTimer = setTimeout(connect, reconnectDelay);
        reconnectDelay = Math.min(reconnectDelay * 2, MAX_RECONNECT_MS);
      };
    }
    connect();

    // Refetch when a long-hidden tab becomes visible again - a Dashboard left
    // open while data was reset elsewhere must not keep showing the old figures.
    let hiddenAt: number | null = null;
    function onVisibilityChange() {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
      } else {
        if (hiddenAt !== null && Date.now() - hiddenAt >= STALE_AFTER_HIDDEN_MS) setVersion((v) => v + 1);
        hiddenAt = null;
      }
    }
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      clearAllTabBadges();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      closedByEffect = true;
      clearTimeout(beamTimer);
      setConnecting(false);
      clearTimeout(reconnectTimer);
      clearTimeout(debounceTimer);
      socket?.close();
    };
  }, [user]);

  return <RealtimeContext.Provider value={version}>{children}</RealtimeContext.Provider>;
}

/** A number that increments whenever the server reports a data change - add it to a fetch effect's dependency array to keep that page live. */
export function useRealtimeVersion(): number {
  return useContext(RealtimeContext);
}
