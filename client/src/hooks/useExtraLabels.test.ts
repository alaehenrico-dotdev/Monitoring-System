import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({ getExtraLabels: vi.fn(), saveExtraLabel: vi.fn() }));
vi.mock("../api/extraLabels", () => api);
const live = vi.hoisted(() => ({ version: 0 }));
vi.mock("../context/RealtimeContext", () => ({ useRealtimeVersion: () => live.version }));

import { useExtraLabels } from "./useExtraLabels";
import { setWholeDayMode } from "../utils/shift";

const KEY = "rts__x1";
const label = (text: string) => [{ columnKey: "rts", slotIndex: 1, label: text }];
const onError = vi.fn();
const open = (date = "2026-12-01") => renderHook((p: { date: string }) => useExtraLabels("ONLINE", p.date, "NIGHT", onError), { initialProps: { date } });

beforeEach(() => {
  vi.clearAllMocks();
  live.version = 0;
  setWholeDayMode(false);
  api.getExtraLabels.mockResolvedValue(label("Old"));
  api.saveExtraLabel.mockResolvedValue({});
});

describe("names of added columns", () => {
  it("shows a rename made on another PC, and Save does not write the old name back over it", async () => {
    const h = open();
    await waitFor(() => expect(h.result.current.names[KEY]).toBe("Old"));
    api.getExtraLabels.mockResolvedValue(label("New"));
    live.version = 1;
    h.rerender({ date: "2026-12-01" });
    await waitFor(() => expect(h.result.current.names[KEY]).toBe("New"));
    await act(() => h.result.current.flush());
    expect(api.saveExtraLabel).not.toHaveBeenCalled();
  });

  it("keeps a name being typed through a refresh, and Save writes it", async () => {
    const h = open();
    await waitFor(() => expect(h.result.current.names[KEY]).toBe("Old"));
    act(() => h.result.current.change(KEY, "Typing"));
    live.version = 1;
    h.rerender({ date: "2026-12-01" });
    await waitFor(() => expect(api.getExtraLabels).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(h.result.current.names[KEY]).toBe("Typing");
    await act(() => h.result.current.flush());
    expect(api.saveExtraLabel).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ label: "Typing", date: "2026-12-01" }));
  });

  it("never writes a Morning name shown on the whole-day sheet to the Night sheet", async () => {
    setWholeDayMode(true);
    api.getExtraLabels.mockImplementation(async (_l: string, _d: string, shift: string) => (shift === "MORNING" ? label("From morning") : []));
    const h = open();
    await waitFor(() => expect(h.result.current.names[KEY]).toBe("From morning"));
    await act(() => h.result.current.flush());
    act(() => h.result.current.commit(KEY));
    expect(api.saveExtraLabel).not.toHaveBeenCalled();
  });

  it("a save that finishes after moving to another date leaves that date's name alone", async () => {
    const h = open();
    await waitFor(() => expect(h.result.current.names[KEY]).toBe("Old"));
    let finish = () => {};
    api.saveExtraLabel.mockReturnValue(new Promise<void>((r) => (finish = r)));
    act(() => h.result.current.change(KEY, "First date"));
    act(() => h.result.current.commit(KEY));
    api.getExtraLabels.mockResolvedValue(label("Second date"));
    h.rerender({ date: "2026-12-02" });
    await act(async () => finish());
    await waitFor(() => expect(h.result.current.names[KEY]).toBe("Second date"));
    await act(() => h.result.current.flush());
    expect(api.saveExtraLabel).toHaveBeenCalledTimes(1);
  });
});
