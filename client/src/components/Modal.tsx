import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { colors } from "../theme";

/**
 * A single reusable centered-overlay modal - used by the Preview dialog on
 * the data entry pages (Section 3.1) and every other confirm/preview dialog
 * in the app, rather than each page rolling its own backdrop/positioning/
 * Escape-to-close handling.
 *
 * Portaled straight onto `document.body` rather than rendered in place, for
 * the usual stacking-context reasons.
 */
export function Modal({
  title,
  onClose,
  children,
  width = 640,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  width?: number;
}) {
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return createPortal(
    <div
      role="presentation"
      onClick={onClose}
      className="ae-modal-overlay"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 200,
        background: "rgba(12, 12, 12, 0.5)",
        backdropFilter: "blur(2px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div
        role="dialog"
        aria-modal
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="ae-modal-panel"
        style={{
          position: "relative",
          // A gentle diagonal fade from the surface into the tinted
          // background, with a neutral hairline and a deep soft shadow, so
          // the dialog lifts off the dimmed page without any coloured edge.
          background:
            "linear-gradient(160deg, var(--ae-surface) 0%, var(--ae-bg-alt) 100%)",
          border: "0.5px solid var(--ae-border)",
          color: colors.ink,
          // Same 8px radius as .ae-page-header/.ae-datepicker/.ae-dropdown -
          // overflow: hidden clips the header/body's square corners to it.
          borderRadius: 4,
          overflow: "hidden",
          boxShadow:
            "0 24px 64px rgba(12, 12, 12, 0.38), 0 2px 8px rgba(12, 12, 12, 0.18)",
          width: "100%",
          maxWidth: width,
          maxHeight: "calc(var(--ae-vh) * 0.85)",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div
          className="ae-modal-header no-print"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "14px 18px",
            borderBottom: `0.5px solid ${colors.border}`,
            flexShrink: 0,
          }}
        >
          <h3 style={{ margin: 0, fontSize: "calc(15px * var(--ae-fs, 1))" }}>{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            title="Close"
            style={{
              border: "none",
              background: "transparent",
              cursor: "pointer",
              fontSize: "calc(18px * var(--ae-fs, 1))",
              lineHeight: 1,
              color: colors.subtleInk,
              padding: 4,
            }}
          >
            ✕
          </button>
        </div>
        <div
          style={{ padding: 18, overflowY: "auto" }}
          className="ae-modal-body"
        >
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}
