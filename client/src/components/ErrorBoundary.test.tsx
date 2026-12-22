import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { isChunkLoadError, reloadOnceForNewVersion } from "../utils/chunkReload";
import { ErrorBoundary } from "./ErrorBoundary";

vi.mock("../utils/errorReporter", () => ({ reportClientError: vi.fn() }));

const gone = new TypeError("Failed to fetch dynamically imported module: https://stocks.example.com/assets/Page-1.js");

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a page whose code file is gone after a deploy", () => {
  it("is told apart from an ordinary error, in every browser's words", () => {
    expect(isChunkLoadError(gone)).toBe(true);
    expect(isChunkLoadError(new TypeError("error loading dynamically imported module: x"))).toBe(true);
    expect(isChunkLoadError(new TypeError("Importing a module script failed."))).toBe(true);
    expect(isChunkLoadError(new TypeError("Failed to fetch"))).toBe(false);
    expect(isChunkLoadError(new TypeError("x is undefined"))).toBe(false);
  });

  it("reloads once; failing again soon after does not reload again, and staged entries are kept", () => {
    const reload = vi.fn();
    sessionStorage.setItem("ala-eh-pending:online:2026-12-01:NIGHT", '{"1":{"stockIn":5}}');
    expect(reloadOnceForNewVersion(reload)).toBe(true);
    vi.runAllTimers();
    expect(reloadOnceForNewVersion(reload)).toBe(false);
    vi.runAllTimers();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem("ala-eh-pending:online:2026-12-01:NIGHT")).toBe('{"1":{"stockIn":5}}');

    // The next deploy, hours later, may do it again.
    vi.advanceTimersByTime(11 * 60 * 1000);
    expect(reloadOnceForNewVersion(reload)).toBe(true);
  });

  it("never reloads offline, or where a loop could not be prevented", () => {
    const reload = vi.fn();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(reloadOnceForNewVersion(reload)).toBe(false);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(reloadOnceForNewVersion(reload)).toBe(false);
    vi.runAllTimers();
    expect(reload).not.toHaveBeenCalled();
  });

  it("the boundary asks for it only for that error", () => {
    const Broken = ({ error }: { error: Error }) => {
      throw error;
    };
    render(
      <ErrorBoundary>
        <Broken error={new Error("x is undefined")} />
      </ErrorBoundary>,
    );
    expect(sessionStorage.getItem("ala-eh-chunk-reload")).toBeNull();
    render(
      <ErrorBoundary>
        <Broken error={gone} />
      </ErrorBoundary>,
    );
    expect(sessionStorage.getItem("ala-eh-chunk-reload")).not.toBeNull();
    vi.clearAllTimers(); // jsdom cannot reload
    expect(screen.getAllByRole("button", { name: "Reload" })).toHaveLength(2);
  });
});

