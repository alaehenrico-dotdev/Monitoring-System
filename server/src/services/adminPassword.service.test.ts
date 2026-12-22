import { beforeEach, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";

const findById = vi.fn();
vi.mock("../repositories/userRepository", () => ({ userRepository: { findById: (id: number) => findById(id) } }));

import { assertAdminPassword } from "./adminPassword.service";

describe("assertAdminPassword", () => {
  beforeEach(() => {
    findById.mockReset();
    findById.mockResolvedValue({ passwordHash: bcrypt.hashSync("right-password", 4) });
  });

  it("accepts the user's own password", async () => {
    await expect(assertAdminPassword(1, "right-password")).resolves.toBeUndefined();
  });

  it("rejects a wrong or missing password with 403", async () => {
    await expect(assertAdminPassword(2, "nope")).rejects.toMatchObject({ status: 403 });
    await expect(assertAdminPassword(2, undefined)).rejects.toMatchObject({ status: 403 });
  });

  it("rejects a password that is not a string, an empty one, and an unknown account - all with 403", async () => {
    for (const odd of [123, { toString: () => "right-password" }, ["right-password"], ""]) {
      await expect(assertAdminPassword(5, odd as never)).rejects.toMatchObject({ status: 403 });
    }
    findById.mockResolvedValue(null);
    await expect(assertAdminPassword(6, "right-password")).rejects.toMatchObject({ status: 403 });
  });

  it("locks out after repeated misses, even for the right password", async () => {
    for (let i = 0; i < 5; i++) await assertAdminPassword(3, "bad").catch(() => {});
    await expect(assertAdminPassword(3, "right-password")).rejects.toMatchObject({ status: 429 });
  });

  it("gives a burst of simultaneous guesses no more tries than one at a time", async () => {
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => assertAdminPassword(7, "bad")));
    const statuses = results.map((r) => (r.status === "rejected" ? r.reason.status : 200));
    expect(statuses.filter((s) => s === 403)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(7);
  });

  it("does not count an attempt the database could not check", async () => {
    findById.mockRejectedValue(new Error("db down"));
    for (let i = 0; i < 6; i++) await expect(assertAdminPassword(8, "right-password")).rejects.toThrow("db down");
    findById.mockResolvedValue({ passwordHash: bcrypt.hashSync("right-password", 4) });
    await expect(assertAdminPassword(8, "right-password")).resolves.toBeUndefined();
  });
});
