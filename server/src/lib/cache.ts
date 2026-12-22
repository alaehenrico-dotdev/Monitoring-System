/**
 * Minimal in-memory TTL cache. This is a single-process Express app talking
 * to one MySQL instance (no horizontal scaling, no Redis in the stack), so a
 * process-local Map is the right amount of caching machinery here - anything
 * more would be solving a scaling problem this app doesn't have yet.
 *
 * Intended for read-heavy, rarely-written data (the product master list is
 * the case in this app: read on almost every grid/report/receipt-form load,
 * written only when an admin adds/edits/deactivates a SKU). Callers must
 * invalidate the relevant key(s) on write - see productRepository.ts.
 */

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const store = new Map<string, CacheEntry<unknown>>();

/// Fetches still running, by key. Callers that miss at the same moment share one query, and
/// invalidating a key also forgets its running fetch: that fetch may have read the row BEFORE
/// the write that invalidated it, so its result must neither be cached nor handed to anyone
/// who asks after the write. (Without this, deactivating an account in the middle of one of
/// its requests could leave "active" cached for another 30 seconds.)
const inFlight = new Map<string, Promise<unknown>>();

/// Keys carry dates, user ids and session ids, so new ones keep appearing; past this size,
/// expired entries are swept out when something is stored.
const SWEEP_AT = 500;

export function getOrSet<T>(key: string, ttlMs: number, fetcher: () => Promise<T>): Promise<T> {
  const hit = store.get(key);
  if (hit && hit.expiresAt > Date.now()) return Promise.resolve(hit.value as T);

  const running = inFlight.get(key);
  if (running) return running as Promise<T>;

  const fetching: Promise<T> = Promise.resolve()
    .then(fetcher)
    .then((value) => {
      if (inFlight.get(key) === fetching) {
        const now = Date.now();
        if (store.size >= SWEEP_AT) {
          for (const [k, entry] of store) if (entry.expiresAt <= now) store.delete(k);
        }
        store.set(key, { value, expiresAt: now + ttlMs });
      }
      return value;
    })
    .finally(() => {
      if (inFlight.get(key) === fetching) inFlight.delete(key);
    });
  inFlight.set(key, fetching);
  return fetching;
}

export function invalidate(key: string) {
  store.delete(key);
  inFlight.delete(key);
}

export function invalidatePrefix(prefix: string) {
  for (const map of [store, inFlight]) {
    for (const key of map.keys()) {
      if (key.startsWith(prefix)) map.delete(key);
    }
  }
}

/// Drops every cached value - for operations that replace data wholesale (a
/// database restore), where no single key can be named.
export function invalidateAll() {
  store.clear();
  inFlight.clear();
}
