import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({ getMe: vi.fn(), login: vi.fn(), changePassword: vi.fn(), loginWithCode: vi.fn(), signOutEverywhere: vi.fn() }));
vi.mock("../api/auth", () => api);
vi.mock("../utils/pushNotifications", () => ({ clearNotificationsOnSignOut: vi.fn() }));

import { ApiError, getToken, setToken, TOKEN_KEY } from "../api/http";
import { AuthProvider, useAuth } from "./AuthContext";

const SHEET = "ala-eh-pending:online:2026-12-01:NIGHT";
const EDITS = JSON.stringify({ 1: { rts: 5 } });
const ana = { id: 1, username: "ana", name: "Ana", role: "ENCODER" };
const ben = { id: 2, username: "ben", name: "Ben", role: "ENCODER" };
const token = (id: number) => `h.${btoa(JSON.stringify({ id }))}.s`;

function Probe() {
  const auth = useAuth();
  return (
    <>
      <span>{auth.loading ? "loading" : (auth.user?.name ?? "out")}</span>
      <p>{auth.sessionError}</p>
      <button type="button" onClick={() => void auth.login("x", "y")}>
        Sign in
      </button>
      <button type="button" onClick={auth.logout}>
        Sign out
      </button>
    </>
  );
}
const open = () =>
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
const signInAs = (user: typeof ana) => {
  api.login.mockResolvedValue({ token: token(user.id), user });
  api.getMe.mockResolvedValue(user);
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
};
/// Another tab stored a new session.
const otherTabSignsIn = (user: typeof ana) => {
  setToken(token(user.id));
  act(() => void window.dispatchEvent(new StorageEvent("storage", { key: TOKEN_KEY, newValue: token(user.id) })));
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  setToken(token(ana.id));
  api.getMe.mockResolvedValue(ana);
});

describe("unsaved edits belong to who made them", () => {
  it("are not shown to the next person after an expired session and a reload, and come back to their owner", async () => {
    const first = open();
    await screen.findByText("Ana");
    sessionStorage.setItem(SHEET, EDITS);
    first.unmount();

    api.getMe.mockRejectedValue(new ApiError(401, "expired"));
    open();
    await screen.findByText("out");
    signInAs(ben);
    await screen.findByText("Ben");
    expect(sessionStorage.getItem(SHEET)).toBeNull();

    signInAs(ana);
    await screen.findByText("Ana");
    expect(sessionStorage.getItem(SHEET)).toBe(EDITS);
  });

  it("are kept, not left in the tab, by a sign-out that never asked about them", async () => {
    open();
    await screen.findByText("Ana");
    sessionStorage.setItem(SHEET, EDITS);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await screen.findByText("out");
    expect(sessionStorage.getItem(SHEET)).toBeNull();
    signInAs(ana);
    await screen.findByText("Ana");
    expect(sessionStorage.getItem(SHEET)).toBe(EDITS);
  });
});

describe("another tab signing in", () => {
  it("as somebody else stops this one, keeping its edits for their owner and the other tab's session", async () => {
    open();
    await screen.findByText("Ana");
    sessionStorage.setItem(SHEET, EDITS);
    otherTabSignsIn(ben);
    await screen.findByText("out");
    expect(screen.getByText(/another tab/)).toBeTruthy();
    expect(sessionStorage.getItem(SHEET)).toBeNull();
    expect(getToken()).toBe(token(ben.id));
    signInAs(ana);
    await screen.findByText("Ana");
    expect(sessionStorage.getItem(SHEET)).toBe(EDITS);
  });

  it("as the same person changes nothing", async () => {
    open();
    await screen.findByText("Ana");
    sessionStorage.setItem(SHEET, EDITS);
    otherTabSignsIn(ana);
    await waitFor(() => expect(screen.getByText("Ana")).toBeTruthy());
    expect(sessionStorage.getItem(SHEET)).toBe(EDITS);
  });
});
