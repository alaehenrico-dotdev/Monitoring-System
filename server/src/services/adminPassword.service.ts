import { verifyPassword } from "../utils/password";
import { userRepository } from "../repositories/userRepository";
import { HttpError } from "../utils/HttpError";

const MAX_FAILURES = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
// One API process (see dataReset.service), so an in-memory counter is enough.
const failures = new Map<number, { count: number; firstAt: number }>();

/// Re-checks the signed-in user's own password before a sensitive action.
/// Throws 403 on a wrong or missing password (not 401, which the client treats
/// as an expired session) and 429 after repeated misses.
export async function assertAdminPassword(userId: number, password: string | undefined): Promise<void> {
  const now = Date.now();
  const entry = failures.get(userId);
  const attempts = entry && now - entry.firstAt <= LOCKOUT_MS ? entry : { count: 0, firstAt: now };
  if (attempts.count >= MAX_FAILURES) {
    throw new HttpError(429, "Too many incorrect passwords - try again in a few minutes");
  }
  // Counted before the (slow, awaited) check, not after it: requests sent all at once would
  // otherwise each see the count as it was and get a guess for free. A right password clears it.
  attempts.count += 1;
  failures.set(userId, attempts);
  let ok: boolean;
  try {
    ok = await isOwnPassword(userId, password);
  } catch (err) {
    // The database could not be read, so nothing was guessed.
    attempts.count -= 1;
    throw err;
  }
  if (!ok) throw HttpError.forbidden("Incorrect password");
  failures.delete(userId);
}

async function isOwnPassword(userId: number, password: string | undefined): Promise<boolean> {
  const user = await userRepository.findById(userId);
  // Verification runs whenever the account exists - never skipped because of what the caller sent. Only a
  // string can be a password; anything else (missing, a number, an object) is checked as "" and so fails.
  const supplied = typeof password === "string" ? password : "";
  const matches = user ? await verifyPassword(supplied, user.passwordHash) : false;
  return matches && supplied.length > 0;
}
