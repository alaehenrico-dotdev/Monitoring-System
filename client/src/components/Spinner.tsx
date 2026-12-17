import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
import { colors } from "../theme";

const SIZES = { sm: 18, md: 28, lg: 44, xl: 72, xxl: 128 } as const;

/// The app's loading indicator: a glowing gold ring with a bright head sweeping
/// round it and a small rising-trend arrow in the middle (styles in feedback.css,
/// .ae-gs). Stands in for a plain spinner everywhere something is waiting. `color`
/// tints it (e.g. red inside a danger button). The header seal's own beam
/// (ActivityBeam) is separate and unchanged. Honors prefers-reduced-motion.
export function Spinner({
  size = "md",
  color = colors.yellow,
}: {
  size?: keyof typeof SIZES | number;
  color?: string;
}) {
  const px = typeof size === "number" ? size : SIZES[size];
  const style = { width: px, height: px, "--lp": `${px}px`, "--ring": color } as CSSProperties;
  return (
    <span aria-hidden className="ae-gs" style={style}>
      <span className="ae-gs-ring" />
      <span className="ae-gs-spin">
        <span className="ae-gs-arc" />
        <span className="ae-gs-dot" />
      </span>
      {px >= 24 && (
        <svg className="ae-gs-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 17l6-6 4 4 7-8" />
          <path d="M15 7h5v5" />
        </svg>
      )}
    </span>
  );
}

/// Centered spinner + label, dropped in wherever a page/section is waiting
/// on an async fetch (Total Stocks, Manual Count, Products, Change Log,
/// Receipts, ...) in place of a bare "Loading…" <p> - one shared look for
/// every wait state instead of each page inventing its own.
export function LoadingBlock({
  label = "Loading…",
  size = "xl",
  minHeight = 120,
}: {
  label?: string;
  size?: keyof typeof SIZES | number;
  minHeight?: number | string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 18,
        minHeight,
        padding: "16px",
        color: colors.subtleInk,
        fontSize: 13,
      }}
    >
      <Spinner size={size} />
      {label && <span style={{ fontWeight: 600 }}>{label}</span>}
    </div>
  );
}

/// Inline variant (spinner + text side by side) for tight spaces that don't
/// have room for LoadingBlock's centered column, e.g. a small card message.
export function InlineLoading({
  label = "Loading…",
  size = "md",
}: {
  label?: string;
  size?: keyof typeof SIZES | number;
}) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 8,
        color: colors.subtleInk,
        fontSize: 13,
      }}
    >
      <Spinner size={size} />
      {label}
    </span>
  );
}

/// Full-screen dimmed backdrop + centered spinner - the unmissable "actively
/// saving, don't touch anything" signal for an action already in progress
/// (unlike LoadingBlock/InlineLoading above, which mark a section that's
/// still waiting on its first fetch). Complements useTopProgress's thin
/// top-of-viewport bar rather than replacing it: that bar reports real
/// per-item progress: this is purely the center-of-screen "something is
/// happening" cue. Styled after Modal.tsx's own overlay (fixed/inset:0,
/// same dim background) but with no bordered dialog panel, and portaled to
/// document.body the same way, for the same stacking-context reasons - with
/// a higher z-index (300 vs Modal's 200) since Save can still be in flight
/// while the dialog that triggered it (e.g. "Unsaved changes") is still
/// open underneath.
export function LoadingOverlay({
  label = "Saving…",
  percent,
}: {
  label?: string;
  /// 0-100, when real per-item progress exists (a multi-row Save). Shown as a
  /// number beside the label - the pulsing logo itself is indeterminate.
  percent?: number;
}) {
  return createPortal(
    <div
      role="status"
      aria-live="polite"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 300,
        background: "rgba(12, 12, 12, 0.55)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 22,
        }}
      >
        <Spinner size="xxl" />
        <span style={{ color: colors.cream, fontSize: 14, fontWeight: 600 }}>
          {label}
          {percent !== undefined && ` ${Math.round(Math.min(100, Math.max(0, percent)))}%`}
        </span>
      </div>
    </div>,
    document.body,
  );
}
