/// The pieces used when something outside this process misbehaves: waiting between tries, and
/// leaving a service alone for a while once it keeps failing.

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/// How long to wait before try number `attempt` + 1: doubles each time up to `capMs`, and is
/// spread at random over its upper half so two callers that collided do not collide again.
export function backoffMs(attempt: number, baseMs: number, capMs: number, random: () => number = Math.random): number {
  const full = Math.min(capMs, baseMs * 2 ** (attempt - 1));
  return Math.round(full / 2 + (full / 2) * random());
}

/// A circuit breaker. After `failures` failures in a row it opens: `allow()` is false for `coolMs`,
/// so callers fail at once instead of each waiting out a timeout. After that one caller is let
/// through as a test; its success closes the breaker, its failure opens it for another `coolMs`.
export function makeBreaker({ failures, coolMs }: { failures: number; coolMs: number }, now: () => number = Date.now) {
  let inARow = 0;
  let openUntil = 0;
  return {
    allow(): boolean {
      if (inARow < failures) return true;
      if (now() < openUntil) return false;
      openUntil = now() + coolMs; // everyone else keeps waiting while this one tests the service
      return true;
    },
    succeeded(): void {
      inARow = 0;
      openUntil = 0;
    },
    /// True when this failure is the one that opened the breaker, so it can be logged once.
    failed(): boolean {
      inARow += 1;
      if (inARow < failures) return false;
      openUntil = now() + coolMs;
      return inARow === failures;
    },
  };
}
