import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const sleep = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../utils/resilience", async (original) => ({ ...(await original<object>()), sleep }));

import { prisma, serializableTransaction } from "./prisma";

const known = (code: string) => new Prisma.PrismaClientKnownRequestError("x", { code, clientVersion: "6" });
afterEach(() => {
  vi.restoreAllMocks();
  sleep.mockClear();
});

describe("serializableTransaction", () => {
  it("waits before trying a conflict again, longer the second time", async () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    const run = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(known("P2034")).mockRejectedValueOnce(known("P2034")).mockResolvedValueOnce("saved");
    expect(await serializableTransaction(async () => "saved")).toBe("saved");
    expect(run).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls).toEqual([[60], [120]]);
  });

  it("does not repeat any other failure", async () => {
    const run = vi.spyOn(prisma, "$transaction").mockRejectedValue(known("P2002"));
    await expect(serializableTransaction(async () => 1)).rejects.toThrow();
    expect(run).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });
});
