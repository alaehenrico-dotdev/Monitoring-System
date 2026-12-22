import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { invalidateAll } from "../lib/cache";
import { HttpError } from "../utils/HttpError";

type Account = Awaited<ReturnType<typeof prisma.user.findMany>>[number];
type Session = Awaited<ReturnType<typeof prisma.userSession.findMany>>[number];

/// A database restore replaces every table, `users` included - so restoring an older backup
/// would bring back old passwords, old roles, old MFA settings and accounts that no longer
/// exist, and quietly lock people out (or let a removed account back in). This runs `work`
/// (the restore plus the migrations that bring the file up to this version) and then puts the
/// accounts back exactly as this server had them: passwords, roles, MFA, active flag and
/// sessions (tokenVersion, and the list of signed-in devices - a device signed out after the
/// backup was taken must stay signed out).
///
/// Accounts that exist only in the backup are NOT deleted - old entries still point at them -
/// but they are deactivated, and renamed if their username is now taken, so nobody can sign in
/// with them. If the accounts cannot be put back, the admin is told: the backup's own passwords
/// and roles are then the ones in force. An entry the backup attributes to an account id that this server also uses is
/// shown under the current account of that id.
export async function keepUserAccountsAcross<T>(work: () => Promise<T>): Promise<T> {
  // Read before anything is touched: if this fails, the restore never starts.
  const before = await prisma.user.findMany();
  const sessions = await prisma.userSession.findMany();
  let result: T;
  try {
    result = await work();
  } catch (err) {
    // The restore's own failure is the one to report.
    await tryPutBack(before, sessions);
    throw err;
  }
  if (!(await tryPutBack(before, sessions))) {
    throw new HttpError(
      500,
      "The backup was restored, but this server's user accounts could not be put back. The passwords and roles in the backup may be in force now - check the server log and every account before anyone uses the system.",
    );
  }
  return result;
}

async function tryPutBack(before: Account[], sessions: Session[]): Promise<boolean> {
  try {
    await putAccountsBack(before);
    // On its own, after the accounts are safely back: they matter more than the device list.
    await prisma.$transaction([prisma.userSession.deleteMany(), prisma.userSession.createMany({ data: sessions })]);
    return true;
  } catch (err) {
    console.error(JSON.stringify({ level: "error", event: "user-accounts-keep-failed", message: err instanceof Error ? err.message : String(err) }));
    return false;
  } finally {
    invalidateAll();
  }
}

async function putAccountsBack(before: Account[]): Promise<void> {
  const keep = new Map(before.map((u) => [u.id, u]));
  await prisma.$transaction(async (tx) => {
    // Step 1: move every username and recovery email out of the way, so step 2 cannot trip a
    // unique constraint (a swapped pair, or a backup account that holds one).
    for (const row of await tx.user.findMany({ select: { id: true, username: true } })) {
      await tx.user.update({
        where: { id: row.id },
        data: keep.has(row.id)
          ? { username: `~restore-${row.id}`, email: null }
          : { username: `${row.username}.restored-${row.id}`, email: null, isActive: false, tokenVersion: { increment: 1 } },
      });
    }
    // Step 2: this server's accounts, exactly as they were.
    for (const u of before) {
      const { id, recoveryCodes, ...rest } = u;
      const data = { ...rest, recoveryCodes: recoveryCodes === null ? Prisma.DbNull : (recoveryCodes as Prisma.InputJsonValue) };
      await tx.user.upsert({ where: { id }, update: data, create: { id, ...data } });
    }
  });
}
