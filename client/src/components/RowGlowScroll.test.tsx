import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";
import { Profiler } from "react";
import { RowGlowScroll } from "./RowGlowScroll";

/// Behaves like the browser's: it reports once as soon as it starts observing, and again when told a size changed.
class FakeResizeObserver {
  static live = new Set<FakeResizeObserver>();
  static reports = 0;
  targets = new Set<Element>();
  constructor(private callback: () => void) {}
  observe(el: Element) {
    this.targets.add(el);
    FakeResizeObserver.live.add(this);
    setTimeout(() => this.report(), 0);
  }
  unobserve() {}
  disconnect() {
    this.targets.clear();
    FakeResizeObserver.live.delete(this);
  }
  report() {
    if (this.targets.size === 0) return;
    FakeResizeObserver.reports += 1;
    act(() => this.callback());
  }
  static resized(tag: string) {
    for (const o of [...FakeResizeObserver.live]) if ([...o.targets].some((t) => t.matches(tag))) o.report();
  }
}

const ROW = 20;
/// Rows are laid out by their place in the table; `offset` pushes all of them down (bigger text, say).
let offset = 0;
const original = Element.prototype.getBoundingClientRect;

beforeEach(() => {
  vi.useFakeTimers();
  offset = 0;
  FakeResizeObserver.live.clear();
  FakeResizeObserver.reports = 0;
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  if (!("DOMRect" in globalThis)) vi.stubGlobal("DOMRect", class { constructor(public left: number, public top: number, public width: number, public height: number) {} });
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const row = this.closest("tr");
    const at = row ? [...row.parentElement!.children].indexOf(row) : 0;
    return { top: row ? offset + at * ROW : 0, left: 0, width: 100, height: ROW } as DOMRect;
  };
});
afterEach(() => {
  Element.prototype.getBoundingClientRect = original;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

let renders = 0;
function Grid({ ids = [1, 2, 3] }: { ids?: number[] }) {
  return (
    <Profiler id="grid" onRender={() => void (renders += 1)}>
      <RowGlowScroll>
        <table>
          <tbody>
            {ids.map((id) => (
              <tr key={id} data-row-id={id}>
                <td>{id}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </RowGlowScroll>
    </Profiler>
  );
}

const outline = (c: HTMLElement) => c.querySelector<HTMLElement>(".ae-row-focus");
const settle = () => act(() => void vi.advanceTimersByTime(1000));

describe("RowGlowScroll outline", () => {
  it("settles after a click: nothing is measured or drawn again while nothing changes", () => {
    const { container, getByText } = render(<Grid />);
    fireEvent.click(getByText("2"));
    expect(outline(container)!.style.top).toBe("20px");
    settle();
    const before = { renders, reports: FakeResizeObserver.reports };
    settle();
    settle();
    expect({ renders, reports: FakeResizeObserver.reports }).toEqual(before);
    expect(FakeResizeObserver.reports).toBeLessThanOrEqual(2); // the first report of what is observed, no more
  });

  it("follows its row when a filter, a sort or a category moves the rows", () => {
    const { container, getByText, rerender } = render(<Grid />);
    fireEvent.click(getByText("2"));
    rerender(<Grid ids={[3, 1, 2]} />);
    expect(outline(container)!.style.top).toBe("40px");
    rerender(<Grid ids={[2]} />);
    expect(outline(container)!.style.top).toBe("0px");
  });

  it("follows its row when the table is laid out anew without a render (a font, the zoom)", () => {
    const { container, getByText } = render(<Grid />);
    fireEvent.click(getByText("2"));
    settle();
    offset = 7;
    FakeResizeObserver.resized("table");
    expect(outline(container)!.style.top).toBe("27px");
    offset = 9;
    FakeResizeObserver.resized("div");
    expect(outline(container)!.style.top).toBe("29px");
  });

  it("goes away with its row", () => {
    const { container, getByText, rerender } = render(<Grid />);
    fireEvent.click(getByText("2"));
    rerender(<Grid ids={[1, 3]} />);
    expect(outline(container)).toBeNull();
    expect(FakeResizeObserver.live.size).toBe(0);
  });

  it("does nothing when the pointer only passes over the rows", () => {
    const { getByText } = render(<Grid />);
    const before = renders;
    fireEvent.mouseOver(getByText("1"));
    fireEvent.mouseOver(getByText("3"));
    expect(renders).toBe(before);
  });
});
