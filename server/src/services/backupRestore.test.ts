import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "events";
import { PassThrough, Readable } from "stream";
import { readdirSync } from "fs";
import { join } from "path";
import type { Request } from "express";

vi.mock("child_process", () => ({ spawn: vi.fn() }));
vi.mock("../config/env", () => ({
  env: { databaseUrl: "mysql://app:s3cret@db:3306/ala_eh", mysqldumpPath: "mysqldump", mysqlPath: "mysql", backupEncryptionKey: null },
}));
const db = vi.hoisted(() => ({ $queryRaw: vi.fn(), $transaction: vi.fn() }));
vi.mock("../lib/prisma", () => ({ prisma: db }));
vi.mock("../lib/cache", () => ({ invalidateAll: vi.fn() }));
vi.mock("../lib/realtime", () => ({ broadcastRealtimeEvent: vi.fn() }));

import { spawn } from "child_process";
import { restoreDatabaseFromStream } from "./backup.service";

const MIGRATIONS = readdirSync(join(__dirname, "../../prisma/migrations"), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name);
const dumpOf = (...tables: string[]) =>
  Readable.from([Buffer.from(["-- MySQL dump 10.13", ...tables.map((t) => `CREATE TABLE \`${t}\` (id int);`), "-- Dump completed"].join("\n"))]) as unknown as Request;

let steps: string[];
function fakeMysql(exitCode: number) {
  vi.mocked(spawn).mockImplementation((() => {
    const proc = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() });
    proc.stdin.resume();
    proc.stdin.on("end", () => {
      steps.push("load");
      proc.emit("close", exitCode);
    });
    return proc;
  }) as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  steps = [];
  fakeMysql(0);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  db.$queryRaw.mockResolvedValue(MIGRATIONS.map((migration_name) => ({ migration_name })));
  db.$transaction.mockImplementation(async (work: (tx: unknown) => Promise<unknown>) => work({ $executeRawUnsafe: vi.fn(async (sql: string) => void steps.push(sql)) }));
});

const historyWithout = (...names: string[]) => db.$queryRaw.mockResolvedValue(MIGRATIONS.filter((m) => !names.some((n) => m.endsWith(n))).map((migration_name) => ({ migration_name })));

describe("restoring a backup from before a newer table existed", () => {
  it("drops the tables the pending migrations will create again, after the load and with foreign keys off", async () => {
    historyWithout("_user_sessions", "_role_entries");
    await restoreDatabaseFromStream(dumpOf("_prisma_migrations", "users", "products"));
    expect(steps).toEqual(["load", "SET FOREIGN_KEY_CHECKS = 0", "DROP TABLE IF EXISTS `role_entries`, `user_sessions`", "SET FOREIGN_KEY_CHECKS = 1"]);
  });

  it("drops nothing when the backup is current, however few tables it holds", async () => {
    await restoreDatabaseFromStream(dumpOf("_prisma_migrations", "users"));
    expect(steps).toEqual(["load"]);
  });

  it("never drops a table the dump holds, or anything for a dump that defines no table", async () => {
    historyWithout("_user_sessions");
    await restoreDatabaseFromStream(dumpOf("_prisma_migrations", "USER_SESSIONS"));
    await restoreDatabaseFromStream(dumpOf());
    expect(steps).toEqual(["load", "load"]);
  });

  it("drops nothing when the load itself failed", async () => {
    historyWithout("_user_sessions");
    fakeMysql(1);
    await expect(restoreDatabaseFromStream(dumpOf("_prisma_migrations", "users"))).rejects.toThrow(/exited with code 1/);
    expect(steps).toEqual(["load"]);
  });

  it("turns foreign key checks back on even when the drop fails", async () => {
    historyWithout("_user_sessions");
    const run = vi.fn(async (sql: string) => {
      steps.push(sql);
      if (sql.startsWith("DROP")) throw new Error("no DROP privilege");
    });
    db.$transaction.mockImplementation(async (work: (tx: unknown) => Promise<unknown>) => work({ $executeRawUnsafe: run }));
    await expect(restoreDatabaseFromStream(dumpOf("_prisma_migrations", "users"))).rejects.toThrow("no DROP privilege");
    expect(steps.at(-1)).toBe("SET FOREIGN_KEY_CHECKS = 1");
  });
});

describe("the mysql client that reads the uploaded file", () => {
  it("has its shell commands switched off, and is not handed this server's secrets", async () => {
    vi.stubEnv("JWT_SECRET", "do-not-leak");
    try {
      await restoreDatabaseFromStream(dumpOf("users"));
    } finally {
      vi.unstubAllEnvs();
    }
    const [, args, options] = vi.mocked(spawn).mock.calls[0];
    expect(args.slice(0, 2)).toEqual(["--loose-sandbox", "--loose-skip-system-command"]);
    expect(args.join(" ")).not.toContain("s3cret");
    const childEnv = (options as { env: Record<string, string> }).env;
    expect(childEnv.MYSQL_PWD).toBe("s3cret");
    expect(childEnv.JWT_SECRET).toBeUndefined();
    expect(Object.keys(childEnv).map((k) => k.toUpperCase())).toContain("PATH");
  });
});
