import { prisma, type Db } from "../lib/prisma";

const DAY_MS = 86_400_000;
/// How long a finished (expired or revoked) session row is kept before it is deleted.
const KEEP_FINISHED_DAYS = 7;

export interface NewSession {
  id: string;
  userId: number;
  device: string;
  ip: string | null;
  remembered: boolean;
  expiresAt: Date;
}

/// The devices a person is signed in on (see UserSession in schema.prisma).
export const sessionRepository = {
  create(data: NewSession, db: Db = prisma) {
    return db.userSession.create({ data });
  },

  findById(id: string) {
    return prisma.userSession.findUnique({ where: { id }, select: { id: true, userId: true, revokedAt: true, expiresAt: true } });
  },

  listActive(userId: number, now = new Date()) {
    return prisma.userSession.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: now } },
      orderBy: { lastSeenAt: "desc" },
      select: { id: true, device: true, ip: true, remembered: true, createdAt: true, lastSeenAt: true, expiresAt: true },
    });
  },

  /// Marks one of the person's own sessions ended. Returns how many rows changed (0 = not theirs, or already ended).
  async revoke(userId: number, id: string, now = new Date()) {
    const { count } = await prisma.userSession.updateMany({ where: { id, userId, revokedAt: null }, data: { revokedAt: now } });
    return count;
  },

  /// Ends every live session of the person, except `exceptId` when given.
  async revokeAll(userId: number, exceptId?: string, now = new Date()) {
    const { count } = await prisma.userSession.updateMany({
      where: { userId, revokedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) },
      data: { revokedAt: now },
    });
    return count;
  },

  touch(id: string, now = new Date()) {
    return prisma.userSession.updateMany({ where: { id, revokedAt: null }, data: { lastSeenAt: now } });
  },

  /// Housekeeping: drops this person's sessions that ended more than a week ago.
  pruneFinished(userId: number, now = new Date()) {
    const cutoff = new Date(now.getTime() - KEEP_FINISHED_DAYS * DAY_MS);
    return prisma.userSession.deleteMany({ where: { userId, OR: [{ expiresAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }] } });
  },
};
