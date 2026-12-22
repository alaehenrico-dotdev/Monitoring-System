import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UserPasswordsPage } from "./UserPasswordsPage";
import { ApiError } from "../api/http";

const api = vi.hoisted(() => ({ listAccounts: vi.fn(), setAccountPassword: vi.fn(), issueResetCode: vi.fn() }));
vi.mock("../api/users", () => api);
vi.mock("../components/Toast", () => ({ showToast: vi.fn() }));

const ACCOUNTS = [
  { id: 1, name: "Ana Cruz", username: "ana", role: "ENCODER", isActive: true },
  { id: 2, name: "Ben Reyes", username: "ben", role: "ENCODER", isActive: false },
];
const dialog = () => screen.getByRole("dialog");

beforeEach(() => {
  vi.clearAllMocks();
  api.listAccounts.mockResolvedValue(ACCOUNTS);
});

describe("UserPasswordsPage - setting a password", () => {
  const passwordFields = () => [...dialog().querySelectorAll<HTMLInputElement>('input[type="password"]')]; // new, confirm, the admin's own
  const openAndFill = async (own: string) => {
    render(<UserPasswordsPage />);
    await screen.findByText("Ana Cruz");
    fireEvent.click(screen.getAllByRole("button", { name: "Set password" })[0]);
    fireEvent.change(passwordFields()[0], { target: { value: "brand-new-pass" } });
    fireEvent.change(passwordFields()[1], { target: { value: "brand-new-pass" } });
    if (own) fireEvent.change(passwordFields()[2], { target: { value: own } });
    return within(dialog()).getByRole("button", { name: "Change password" }) as HTMLButtonElement;
  };

  it("needs the admin's own password, and sends it along", async () => {
    api.setAccountPassword.mockResolvedValue({ success: true });
    const save = await openAndFill("");
    expect(save.disabled).toBe(true);
    fireEvent.change(passwordFields()[2], { target: { value: "my-admin-pw" } });
    fireEvent.click(save);
    await waitFor(() => expect(api.setAccountPassword).toHaveBeenCalledWith(1, "brand-new-pass", "my-admin-pw"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("stays open and says so when the admin's password is wrong", async () => {
    api.setAccountPassword.mockRejectedValue(new ApiError(403, "Incorrect password"));
    fireEvent.click(await openAndFill("nope"));
    expect((await within(dialog()).findByRole("alert")).textContent).toBe("Incorrect password");
  });
});

describe("UserPasswordsPage - reset codes", () => {
  it("offers a reset code for active accounts only", async () => {
    render(<UserPasswordsPage />);
    await screen.findByText("Ana Cruz");
    expect(screen.getAllByRole("button", { name: "Set password" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Reset code" })).toHaveLength(1);
  });

  it("asks for the admin's password, then shows the code once with its expiry and how to use it", async () => {
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    api.issueResetCode.mockResolvedValue({ code: "ABCDE-FGHJK", expiresAt });
    render(<UserPasswordsPage />);
    await screen.findByText("Ana Cruz");
    fireEvent.click(screen.getByRole("button", { name: "Reset code" }));

    const create = within(dialog()).getByRole("button", { name: "Create reset code" }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    fireEvent.change(dialog().querySelector('input[type="password"]') as HTMLInputElement, { target: { value: "my-admin-pw" } });
    fireEvent.click(create);

    await waitFor(() => expect(api.issueResetCode).toHaveBeenCalledWith(1, "my-admin-pw"));
    expect(await within(dialog()).findByText("ABCDE-FGHJK")).toBeTruthy();
    expect(within(dialog()).getByText(/30 minutes/)).toBeTruthy();
    expect(within(dialog()).getByText(/Forgot password\?/)).toBeTruthy();
    // The password field is gone, and a way to copy the code is offered.
    expect(dialog().querySelector('input[type="password"]')).toBeNull();
    expect(within(dialog()).getByRole("button", { name: "Copy" })).toBeTruthy();
    fireEvent.click(within(dialog()).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows a wrong admin password instead of a code", async () => {
    api.issueResetCode.mockRejectedValue(new ApiError(403, "Incorrect password"));
    render(<UserPasswordsPage />);
    await screen.findByText("Ana Cruz");
    fireEvent.click(screen.getByRole("button", { name: "Reset code" }));
    fireEvent.change(dialog().querySelector('input[type="password"]') as HTMLInputElement, { target: { value: "nope" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Create reset code" }));
    expect((await within(dialog()).findByRole("alert")).textContent).toBe("Incorrect password");
    expect(within(dialog()).queryByText(/ABCDE/)).toBeNull();
  });
});
