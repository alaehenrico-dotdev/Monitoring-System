import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

const service = vi.hoisted(() => ({ createUser: vi.fn(), issueResetCode: vi.fn(), listUsers: vi.fn(), resetUserPassword: vi.fn(), setUserActive: vi.fn() }));
vi.mock("../services/users.service", () => service);
const own = vi.hoisted(() => ({ assertAdminPassword: vi.fn() }));
vi.mock("../services/adminPassword.service", () => own);

import { HttpError } from "../utils/HttpError";
import { patchUserPassword, postUser } from "./users.controller";

const makeRes = () => {
  const res = { status: vi.fn(() => res), json: vi.fn() };
  return res;
};
const call = (handler: (req: Request, res: Response) => Promise<void>, req: object) => handler({ user: { id: 7 }, params: {}, ...req } as unknown as Request, makeRes() as unknown as Response);

const account = { name: "Ben", username: "ben", password: "brand-new-pass", role: "ENCODER" };

beforeEach(() => {
  vi.clearAllMocks();
  own.assertAdminPassword.mockResolvedValue(undefined);
});

describe("creating an account and setting a password need the admin's own password", () => {
  it("creates the account once it is checked, without passing it on", async () => {
    await call(postUser, { body: { ...account, adminPassword: "my-pw" } });
    expect(own.assertAdminPassword).toHaveBeenCalledWith(7, "my-pw");
    expect(service.createUser).toHaveBeenCalledWith(account, 7);
  });

  it("sets a password once it is checked - the admin's own account included", async () => {
    await call(patchUserPassword, { params: { id: "7" }, body: { password: "brand-new-pass", adminPassword: "my-pw" } });
    expect(own.assertAdminPassword).toHaveBeenCalledWith(7, "my-pw");
    expect(service.resetUserPassword).toHaveBeenCalledWith(7, "brand-new-pass", 7);
  });

  it("does neither when it is missing or wrong", async () => {
    await expect(call(postUser, { body: account })).rejects.toMatchObject({ status: 400 });
    await expect(call(patchUserPassword, { params: { id: "5" }, body: { password: "brand-new-pass" } })).rejects.toMatchObject({ status: 400 });
    own.assertAdminPassword.mockRejectedValue(HttpError.forbidden("Incorrect password"));
    await expect(call(postUser, { body: { ...account, adminPassword: "nope" } })).rejects.toMatchObject({ status: 403 });
    await expect(call(patchUserPassword, { params: { id: "5" }, body: { password: "brand-new-pass", adminPassword: "nope" } })).rejects.toMatchObject({ status: 403 });
    expect(service.createUser).not.toHaveBeenCalled();
    expect(service.resetUserPassword).not.toHaveBeenCalled();
  });
});
