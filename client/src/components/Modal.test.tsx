import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import { Modal } from "./Modal";

const escape = () => fireEvent.keyDown(document.body, { key: "Escape" });

/// A review with a confirmation on top of it, as in the import and the product order dialogs.
function Stack({ onReviewClose, busy = false }: { onReviewClose: () => void; busy?: boolean }) {
  const [confirming, setConfirming] = useState(false);
  return (
    // A new function on every render, as callers pass it: that must not change which dialog is on top.
    <Modal title="Review" onClose={() => onReviewClose()}>
      <button onClick={() => setConfirming(true)}>Ask</button>
      {confirming && (
        <ConfirmDialog title="Sure?" confirmLabel="Yes" busy={busy} onConfirm={vi.fn()} onCancel={() => setConfirming(false)}>
          Really?
        </ConfirmDialog>
      )}
    </Modal>
  );
}

describe("Modal and Escape", () => {
  it("closes only the dialog on top, one per key press", () => {
    const onReviewClose = vi.fn();
    render(<Stack onReviewClose={onReviewClose} />);
    fireEvent.click(screen.getByText("Ask"));
    escape();
    expect(screen.queryByRole("dialog", { name: "Sure?" })).toBeNull();
    expect(onReviewClose).not.toHaveBeenCalled();
    escape();
    expect(onReviewClose).toHaveBeenCalledTimes(1);
  });

  it("a busy confirmation ignores Escape and still shields the dialog under it", () => {
    const onReviewClose = vi.fn();
    render(<Stack onReviewClose={onReviewClose} busy />);
    fireEvent.click(screen.getByText("Ask"));
    escape();
    expect(screen.getByRole("dialog", { name: "Sure?" })).toBeTruthy();
    expect(onReviewClose).not.toHaveBeenCalled();
  });

  it("leaves an Escape something else already used, and stops listening once closed", () => {
    const onClose = vi.fn();
    const { unmount } = render(
      <Modal title="Review" onClose={onClose}>
        <input aria-label="search" onKeyDown={(e) => e.preventDefault()} />
      </Modal>,
    );
    fireEvent.keyDown(screen.getByLabelText("search"), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    unmount();
    escape();
    expect(onClose).not.toHaveBeenCalled();
  });
});
