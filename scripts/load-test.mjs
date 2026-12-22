/* eslint-disable no-console */
// Load test (npm run load:test): many people reading the main pages at once, for a set time, then
// how fast the answers were. Reads only - it never saves anything.
//
// It refuses to run against anything but this computer. Use a test copy of the API and database,
// not the one people work on, and lift that copy's request limit or the limiter is all it measures:
//
//   RATE_LIMIT_GLOBAL_MAX=1000000 PORT=4499 DATABASE_URL=<test database> npm run start --workspace server
//   LOAD_API_URL=http://127.0.0.1:4499 LOAD_USERNAME=admin LOAD_PASSWORD=... npm run load:test
//
// Optional: LOAD_USERS (default 20), LOAD_SECONDS (default 20), LOAD_DATE (default today).
// Ends with an error when any request failed or the slowest 5% took over LOAD_MAX_P95_MS (1000).
const base = process.env.LOAD_API_URL ?? "";
const users = Number(process.env.LOAD_USERS ?? 20);
const seconds = Number(process.env.LOAD_SECONDS ?? 20);
const maxP95 = Number(process.env.LOAD_MAX_P95_MS ?? 1000);
const date = process.env.LOAD_DATE ?? new Date().toLocaleDateString("en-CA");

function stop(message) {
  console.error(message);
  process.exit(1);
}
if (!base) stop("Set LOAD_API_URL to a test copy of the API (see the top of this file).");
if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(base).hostname)) stop("LOAD_API_URL must be on this computer.");
if (![users, seconds, maxP95].every((n) => Number.isFinite(n) && n > 0)) stop("LOAD_USERS, LOAD_SECONDS and LOAD_MAX_P95_MS must be numbers above 0.");

const login = await fetch(new URL("/api/auth/login", base), {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ username: process.env.LOAD_USERNAME, password: process.env.LOAD_PASSWORD }),
});
if (!login.ok) stop(`Could not sign in (${login.status}). Check LOAD_USERNAME and LOAD_PASSWORD.`);
const { token } = await login.json();
const me = await (await fetch(new URL("/api/auth/me", base), { headers: { Authorization: `Bearer ${token}` } })).json();
if (me.mustChangePassword) stop("This account must choose its own password first. Sign in with it once in the app, then run this again.");

const paths = [
  `/api/online-stock?date=${date}&shift=MORNING`,
  `/api/offline-stock?date=${date}&shift=MORNING`,
  `/api/total-stocks?date=${date}`,
  "/api/products",
  "/api/auth/me",
];
const times = new Map(paths.map((p) => [p, []]));
const failures = new Map();
const until = Date.now() + seconds * 1000;

async function person(n) {
  for (let i = n; Date.now() < until; i++) {
    const path = paths[i % paths.length];
    const started = performance.now();
    let result;
    try {
      const res = await fetch(new URL(path, base), { headers: { Authorization: `Bearer ${token}` } });
      await res.arrayBuffer();
      result = res.ok ? null : String(res.status);
    } catch {
      result = "no answer";
    }
    times.get(path).push(performance.now() - started);
    if (result) failures.set(result, (failures.get(result) ?? 0) + 1);
  }
}
await Promise.all(Array.from({ length: users }, (_, n) => person(n)));

const at = (sorted, p) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0);
const row = (name, list) => {
  const sorted = [...list].sort((a, b) => a - b);
  return { page: name, requests: sorted.length, "typical ms": at(sorted, 0.5), "slowest 5% ms": at(sorted, 0.95), "slowest ms": at(sorted, 1) };
};
const all = [...times.values()].flat();
console.table([...paths.map((p) => row(p.split("?")[0], times.get(p))), row("all", all)]);
console.log(`${users} people for ${seconds}s: ${Math.round(all.length / seconds)} requests a second`);

const p95 = row("all", all)["slowest 5% ms"];
if (failures.size) stop(`FAILED: ${[...failures].map(([why, n]) => `${n} x ${why}`).join(", ")}${failures.has("429") ? " (429 = the request limit; see the top of this file)" : ""}`);
if (p95 > maxP95) stop(`FAILED: the slowest 5% took ${p95} ms or more; the limit is ${maxP95} ms.`);
console.log("OK");
