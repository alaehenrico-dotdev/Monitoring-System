import { useRef } from "react";
import type { ButtonHTMLAttributes, CSSProperties, InputHTMLAttributes, KeyboardEvent, MouseEvent, LabelHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import { colors } from "../theme";
import { Spinner } from "./Spinner";

/**
 * Shared form controls. Every text field, date field, select, and button in
 * the app should render through these instead of a bare <input>/<select>/
 * <button> with its own one-off inline style - that's what let the date
 * pickers, location fields, and buttons drift out of sync with each other
 * across pages. Styling itself lives in the .ae-* classes in index.css so
 * focus/hover states (which inline styles can't express) stay centralized too.
 */

/// A focused number input steps its value when the mouse wheel scrolls over it,
/// so scrolling a page past a cell silently changes the figure. Blurring on
/// wheel drops focus (the browser only steps a focused input) and lets the page
/// scroll as normal.
const blurOnWheel = (e: { currentTarget: HTMLInputElement }) => e.currentTarget.blur();

export function TextInput({ className = "", onWheel, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`ae-input ${className}`.trim()} onWheel={rest.type === "number" ? (e) => { blurOnWheel(e); onWheel?.(e); } : onWheel} {...rest} />;
}

interface NumberCellInputProps {
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  /** Runs after the built-in select-all on focus. */
  onFocus?: () => void;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  step?: number;
  /** Accept Excel-style entries like "4+2" or "+2" (renders a text input). */
  formula?: boolean;
  className?: string;
  style?: CSSProperties;
  "data-cell"?: string;
  /** Native tooltip - StockGrid uses it for cell history and validation hints. */
  title?: string;
  "aria-invalid"?: boolean;
  /** Right-click menu for this cell (StockGrid's cell history / quick actions).
   *  Bound to the input itself, not the wrapper, so right-clicking the stepper
   *  buttons still gets the browser's own menu. */
  onContextMenu?: (e: MouseEvent<HTMLInputElement>) => void;
  /** Hover is tracked on the wrapper, so it still fires over the stepper buttons. */
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}

/**
 * A grid-cell number input (.ae-input-cell) with its own up/down stepper
 * instead of the browser's native one. The native spin buttons are hidden
 * in CSS (see .ae-number-cell in index.css) because their scroll-wheel/
 * ArrowUp/ArrowDown stepping fights with the grid's own arrow-key row
 * navigation (StockGrid's handleKeyDown moves between cells on those keys),
 * and their unthemed OS styling stands out against the dark cell fill.
 * These replacement buttons only ever run onChange - never onBlur's commit
 * directly - so a click steps the draft value exactly like typing would. The
 * arrows also show on hover, so a step first puts the focus in the input:
 * without it there is no blur, and the new figure would never be committed.
 */
export function NumberCellInput({ value, onChange, onBlur, onFocus, onKeyDown, step = 1, formula = false, className = "", style, onMouseEnter, onMouseLeave, ...rest }: NumberCellInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  function stepBy(delta: number) {
    const current = Number(value);
    inputRef.current?.focus();
    // A formula still being typed ("4+2") is left alone rather than replaced.
    if (Number.isNaN(current)) return;
    onChange(String(Math.max(0, current + delta)));
  }
  return (
    <span className="ae-number-cell" style={style} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>
      <input
        ref={inputRef}
        className={`ae-input ae-input-cell ${className}`.trim()}
        // A native number input refuses "+", so a formula cell is a text input
        // with the numeric keypad hint instead.
        type={formula ? "text" : "number"}
        inputMode={formula ? "decimal" : undefined}
        autoComplete={formula ? "off" : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={(e) => {
          e.currentTarget.select();
          onFocus?.();
        }}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
        onWheel={blurOnWheel}
        {...rest}
      />
      <span className="ae-number-cell-spin">
        {/* mousedown keeps focus on the input (rather than the button) so clicking never fires the input's own onBlur commit first */}
        <button type="button" tabIndex={-1} aria-label="Increase" className="ae-number-cell-spin-up" onMouseDown={(e) => e.preventDefault()} onClick={() => stepBy(step)} />
        <button type="button" tabIndex={-1} aria-label="Decrease" className="ae-number-cell-spin-down" onMouseDown={(e) => e.preventDefault()} onClick={() => stepBy(-step)} />
      </span>
    </span>
  );
}

export function Select({ className = "", children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={`ae-select ${className}`.trim()} {...rest}>
      {children}
    </select>
  );
}

// Omits the handful of event props (drag/animation lifecycle) where React's
// own DOM event type and Framer Motion's gesture/animation-definition type
// of the same name conflict - no caller here ever passes these anyway.
interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "md" | "sm";
  /// An async action is running: the button is disabled (so it cannot be
  /// clicked twice), announced as busy, and shows a spinner before its content.
  loading?: boolean;
  /// What to show next to the spinner instead of `children` while loading
  /// (e.g. "Closing…", or just the text label when `children` also holds an
  /// icon the spinner replaces).
  loadingLabel?: ReactNode;
}

/// The shared button. A plain <button>: when a toolbar changes size (Toolbar.tsx)
/// its buttons simply take their new size at once - animating that reshape
/// squashed them mid-resize, so nothing animates it any more. Hover and press
/// feedback comes from `.ae-btn` in index.css.
export function Button({
  variant = "primary",
  size = "md",
  className = "",
  loading = false,
  loadingLabel,
  disabled,
  children,
  ...rest
}: ButtonProps) {
  const sizeClass = size === "sm" ? "ae-btn-sm" : "";
  return (
    <button
      className={`ae-btn ae-btn-${variant} ${sizeClass} ${className}`.trim()}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? (
        <>
          <Spinner size="sm" color={variant === "primary" ? colors.black : undefined} />
          {loadingLabel ?? children}
        </>
      ) : (
        children
      )}
    </button>
  );
}

function Label({ children, ...rest }: LabelHTMLAttributes<HTMLLabelElement> & { children: ReactNode }) {
  return (
    <label style={{ display: "block", fontSize: "calc(12px * var(--ae-fs, 1))", marginBottom: 4, color: colors.subtleInk, fontWeight: 600 }} {...rest}>
      {children}
    </label>
  );
}

/** Label + control stacked - the "Date" / "Location" / etc. filter-bar pattern used across pages. */
export function Field({ label, children, style, htmlFor, action }: { label: string; children: ReactNode; style?: CSSProperties; htmlFor?: string; action?: ReactNode }) {
  return (
    <div style={style}>
      {/* htmlFor ties the label to its control (the control needs the matching id): clicking the label
          focuses it and assistive tech reads it. Without it the two are only neighbours. */}
      {action ? (
        // `action` is a small control on the label's right edge (e.g. "Show" on a password field).
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
          <Label htmlFor={htmlFor}>{label}</Label>
          <span style={{ marginBottom: 4, fontSize: "calc(12px * var(--ae-fs, 1))" }}>{action}</span>
        </div>
      ) : (
        <Label htmlFor={htmlFor}>{label}</Label>
      )}
      {children}
    </div>
  );
}
