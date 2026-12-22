import { EventEmitter } from "node:events";
import type { NextFunction, Request, Response } from "express";
import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

/// An in-memory idempotency_keys table: enough of Prisma's surface for the middleware.
interface Row { userId: number; key: string; requestHash: string; statusCode: number | null; responseBody: unknown; createdAt: Date }
const rows = vi.hoisted(() => new Map<string, unknown>()) as Map<string, Row>;
const id = (w: { userId_key: { userId: number; key: string } }) => `${w.userId_key.userId}:${w.userId_key.key}`;

vi.mock("../lib/prisma", () => ({
  prisma: {
    idempotencyKey: {
      create: vi.fn(async ({ data }: { data: Row }) => {
        const k = `${data.userId}:${data.key}`;
        if (rows.has(k)) throw new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "x" });
        rows.set(k, { ...data, statusCode: null, responseBody: null, createdAt: new Date() });
      }),
      findUnique: vi.fn(async ({ where }: { where: Parameters<typeof id>[0] }) => rows.get(id(where)) ?? null),
      update: vi.fn(async ({ where, data }: { where: Parameters<typeof id>[0]; data: Partial<Row> }) => {
        Object.assign(rows.get(id(where))!, data);
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Row; data: Partial<Row> }) => {
        const row = rows.get(`${where.userId}:${where.key}`);
        if (!row || row.statusCode !== null || row.createdAt.getTime() !== where.createdAt.getTime()) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
      delete: vi.fn(async ({ where }: { where: Parameters<typeof id>[0] }) => {
        rows.delete(id(where));
      }),
    },
  },
}));
vi.mock("../utils/jwt", () => ({ verifyToken: () => ({ id: 1 }) }));

import { idempotency } from "./idempotency";

const KEY = "key-12345678";
const flush = () => new Promise((r) => setTimeout(r, 0));

class FakeResponse extends EventEmitter {
  statusCode = 200;
  writableFinished = false;
  body: unknown;
  setHeader() {}
  status(code: number) {
    this.statusCode = code;
    return this;
  }
  json(b: unknown) {
    this.body = b;
    this.end();
    return this;
  }
  end() {
    return this;
  }
}

async function send(body: unknown = { qty: 5 }) {
  const headers: Record<string, string> = { "idempotency-key": KEY };
  const req = { method: "POST", originalUrl: "/api/pending-releases", body, headers: { authorization: "Bearer t" }, header: (n: string) => headers[n] };
  const res = new FakeResponse();
  const next = vi.fn();
  idempotency(req as unknown as Request, res as unknown as Response, next as unknown as NextFunction);
  await flush();
  return { res, next, ran: next.mock.calls.length === 1 && next.mock.calls[0].length === 0, error: next.mock.calls[0]?.[0] as { status?: number } | undefined };
}

beforeEach(() => rows.clear());

describe("idempotency", () => {
  it("replays the first answer to a retry", async () => {
    const first = await send();
    expect(first.ran).toBe(true);
    first.res.status(201).json({ id: 9 });
    await flush();

    const retry = await send();
    expect(retry.ran).toBe(false);
    expect(retry.res.statusCode).toBe(201);
    expect(retry.res.body).toEqual({ id: 9 });
  });

  it("does not run a retry beside a save whose browser gave up waiting", async () => {
    const first = await send();
    first.res.emit("close"); // the client timed out; the handler is still working
    await flush();
    expect((await send()).error?.status).toBe(409);

    first.res.status(201).json({ id: 9 }); // it finishes with nobody listening
    await flush();
    const retry = await send();
    expect(retry.ran).toBe(false);
    expect(retry.res.body).toEqual({ id: 9 });
  });

  it("releases the key when the save failed, so a retry runs", async () => {
    (await send()).res.status(400).json({ error: "no" });
    await flush();
    expect((await send()).ran).toBe(true);
  });

  it("refuses the same key for a different request", async () => {
    await send();
    expect((await send({ qty: 6 })).error?.status).toBe(422);
  });

  it("takes over a key left behind by a process that died, once", async () => {
    await send();
    rows.get(`1:${KEY}`)!.createdAt = new Date(Date.now() - 11 * 60 * 1000);
    expect((await send()).ran).toBe(true);
    expect((await send()).error?.status).toBe(409);
  });
});
