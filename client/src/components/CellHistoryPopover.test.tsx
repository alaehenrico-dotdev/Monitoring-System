import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CellHistoryPopover } from "./CellHistoryPopover";

vi.mock("../utils/cellHistory", async (orig) => ({ ...(await orig<typeof import("../utils/cellHistory")>()), fetchCellHistory: () => Promise.resolve([]) }));

const target = { x: 10, y: 10, table: "daily_online_stock", recordId: 5, colKey: "stockIn", columnLabel: "Stocks In", productName: "Sweet A" };

describe("CellHistoryPopover", () => {
  it("stays open while a long reason scrolls inside its box, and closes when the page scrolls", async () => {
    const onClose = vi.fn();
    render(
      <>
        <div data-testid="grid" />
        <CellHistoryPopover target={target} onClose={onClose} />
      </>,
    );
    fireEvent.click(await screen.findByText("Request correction…"));
    const reason = screen.getByLabelText("Reason for the correction") as HTMLTextAreaElement;
    fireEvent.change(reason, { target: { value: "a long reason ".repeat(20) } });
    fireEvent.scroll(reason);
    fireEvent.scroll(screen.getByRole("dialog"));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.scroll(screen.getByTestId("grid"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
