import { useEffect, useRef, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { isMovementRole, phoneNavPages } from "../config/navigation";
import { Sidebar } from "./Sidebar";
import { BackToTop } from "./BackToTop";
import { PhoneBottomNav } from "./PhoneBottomNav";
import { Toast, ToastHost } from "./Toast";
import { QuickJump } from "./QuickJump";
import { ConfirmDialog } from "./ConfirmDialog";
import { SessionExpiredDialog } from "./SessionExpiredDialog";
import { NavDrawerProvider } from "../context/NavDrawerContext";
import { useAuth } from "../context/AuthContext";
import { useOnlineStatus } from "../hooks/useOnlineStatus";
import { usePhoneAttribute } from "../hooks/useReadOnlyPhone";
import { useUnsavedWorkGuard } from "../hooks/useUnsavedWorkGuard";
import { useSessionExpiryWatch } from "../hooks/useSessionExpiryWatch";
import { countAllUnsavedWork } from "../utils/unsavedWork";
import { colors, fonts } from "../theme";

export function Layout() {
  const mainRef = useRef<HTMLElement>(null);
  const { online } = useOnlineStatus();
  const phone = usePhoneAttribute();
  const [phoneNoteDismissed, setPhoneNoteDismissed] = useState(false);
  // The read-only note is shown once, then gets out of the way by itself (it sat over the page until closed).
  useEffect(() => {
    if (!phone || phoneNoteDismissed) return;
    const timer = setTimeout(() => setPhoneNoteDismissed(true), 7000);
    return () => clearTimeout(timer);
  }, [phone, phoneNoteDismissed]);
  const [offlineDismissed, setOfflineDismissed] = useState(false);
  const {
    user,
    sessionExpired,
    expireSession,
    recoveredDrafts,
    dismissRecovered,
  } = useAuth();
  // Which way a page change goes along the tab order (the bottom nav's), so the new page slides in from
  // that side: "fwd" for a tab further along, "back" for one before, none (a plain fade) otherwise.
  // (State adjusted while rendering, React's pattern for a value derived from the previous one.)
  const { pathname } = useLocation();
  const [route, setRoute] = useState<{ path: string; dir: "fwd" | "back" | undefined }>({ path: pathname, dir: undefined });
  if (route.path !== pathname) {
    const order = phoneNavPages(user?.role).map((p) => p.to);
    const at = (path: string) => order.findIndex((to) => path === to || path.startsWith(to + "/"));
    const from = at(route.path);
    const to = at(pathname);
    setRoute({ path: pathname, dir: from < 0 || to < 0 || from === to ? undefined : to > from ? "fwd" : "back" });
  }
  // Set (to the function that actually closes the window) when the desktop
  // app's close button is pressed with unsaved work - see useUnsavedWorkGuard.
  const [closePrompt, setClosePrompt] = useState<(() => void) | null>(null);
  useUnsavedWorkGuard(user?.id, (proceed) => setClosePrompt(() => proceed));
  const minutesLeft = useSessionExpiryWatch(
    user !== null && !sessionExpired,
    expireSession,
  );
  const [expiryWarnDismissed, setExpiryWarnDismissed] = useState(false);
  // Reset during render (not in an effect) so there is no extra commit.
  if (minutesLeft === null && expiryWarnDismissed) setExpiryWarnDismissed(false);
  // Show the offline notice again the next time the connection drops.
  if (online && offlineDismissed) setOfflineDismissed(false);

  return (
    // Sidebar is now a floating overlay only (no docked width to reserve),
    // opened from the logo button in each page's own PageHeader rather than
    // a trigger of its own - NavDrawerProvider is the shared open/close
    // state both of those need despite not being direct siblings (the
    // header is rendered deep inside <Outlet/>, not next to <Sidebar/>).
    <NavDrawerProvider>
      <div
        className="app-shell"
        style={{
          fontFamily: fonts.body,
          height: "var(--ae-vh)",
          display: "flex",
          overflow: "hidden",
        }}
      >
        <Sidebar />
        {/* Ctrl+K from anywhere - mounted here, not per page, so the
            shortcut and the header's search button work on every route. */}
        <QuickJump />

        <main
          ref={mainRef}
          className="ae-main"
          data-nav-dir={route.dir}
          // No background of its own: .app-shell paints the page color plus the
          // Ala Eh! seal watermark (see index.css), and this sits on top of both.
          style={{
            flex: 1,
            height: "100%",
            overflowX: "hidden",
            overflowY: "auto",
            color: colors.ink,
          }}
        >
          <Outlet />
        </main>
        {/* Phone: the page tabs live here, under the page (styles/phone.css stacks the shell). */}
        {phone && <PhoneBottomNav />}
        <Toast
          id="server-offline"
          message={
            !online && !offlineDismissed
              ? "Server unreachable. Reconnect to continue."
              : null
          }
          variant="warning"
          duration={null}
          onDismiss={() => setOfflineDismissed(true)}
        />
        <Toast
          id="phone-readonly"
          message={
            // The auditor counts on a phone: the read-only note would be wrong for them.
            phone && !phoneNoteDismissed && user?.role !== "AUDITOR" && !isMovementRole(user?.role)
              ? "Phone view is read-only. To enter or edit stock, use your browser's \"Desktop site\" option."
              : null
          }
          variant="info"
          duration={null}
          onDismiss={() => setPhoneNoteDismissed(true)}
        />
        <Toast
          id="session-expiring"
          message={
            minutesLeft !== null && !expiryWarnDismissed
              ? `Session expires in ${minutesLeft} min. Save your work.`
              : null
          }
          variant="warning"
          duration={null}
          onDismiss={() => setExpiryWarnDismissed(true)}
        />
        <Toast
          id="drafts-recovered"
          message={
            recoveredDrafts > 0
              ? `Recovered unsaved edits on ${recoveredDrafts} sheet${recoveredDrafts === 1 ? "" : "s"}. Open the entry page to save.`
              : null
          }
          variant="info"
          duration={null}
          onDismiss={dismissRecovered}
        />
        {sessionExpired && <SessionExpiredDialog />}
        {closePrompt && (
          <ConfirmDialog
            title="Close with unsaved changes?"
            confirmLabel="Close anyway"
            onCancel={() => setClosePrompt(null)}
            onConfirm={() => {
              closePrompt();
              setClosePrompt(null);
            }}
          >
            You have {countAllUnsavedWork()} unsaved change
            {countAllUnsavedWork() === 1 ? "" : "s"} that haven't been saved to
            the server. They're backed up on this computer and will come back
            the next time you sign in, but nobody else can see them until you
            save.
          </ConfirmDialog>
        )}
        <ToastHost />
        <BackToTop containerRef={mainRef} />
      </div>
    </NavDrawerProvider>
  );
}
