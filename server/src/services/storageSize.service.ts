import { prisma } from "../lib/prisma";
import { listBackupFiles } from "./backupVerify.service";

export interface TableSize {
  name: string;
  rows: number;
  bytes: number;
}

export interface StorageSize {
  databaseBytes: number;
  dataBytes: number;
  indexBytes: number;
  tableCount: number;
  largestTables: TableSize[];
  backupFiles: { count: number; bytes: number };
}

interface SizeRow {
  name: string;
  rows: bigint | number | null;
  dataBytes: bigint | number | null;
  indexBytes: bigint | number | null;
}

const num = (v: bigint | number | null | undefined) => Number(v ?? 0);

/// How much room the server's data takes: the database itself (data + indexes, from
/// MySQL's own table statistics, so row counts are estimates) and the backup files
/// kept on the server. Read-only.
export async function getStorageSize(): Promise<StorageSize> {
  const rows = await prisma.$queryRaw<SizeRow[]>`
    SELECT TABLE_NAME AS name, TABLE_ROWS AS \`rows\`, DATA_LENGTH AS dataBytes, INDEX_LENGTH AS indexBytes
    FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'`;
  const tables = rows.map((r) => ({ name: r.name, rows: num(r.rows), data: num(r.dataBytes), index: num(r.indexBytes) }));
  const dataBytes = tables.reduce((s, t) => s + t.data, 0);
  const indexBytes = tables.reduce((s, t) => s + t.index, 0);
  const files = await listBackupFiles().catch(() => []);
  return {
    databaseBytes: dataBytes + indexBytes,
    dataBytes,
    indexBytes,
    tableCount: tables.length,
    largestTables: tables
      .map((t) => ({ name: t.name, rows: t.rows, bytes: t.data + t.index }))
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 6),
    backupFiles: { count: files.length, bytes: files.reduce((s, f) => s + f.sizeBytes, 0) },
  };
}
