import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// The service worker is a plain script: run here against a small stand-in for the browser's cache storage, to check
// what a tab left open across a deploy still gets.
const source = readFileSync(join(__dirname, "..", "public", "sw.js"), "utf8").replace("__SW_VERSION__", "v3");
const ORIGIN = "https://stocks.example.com";
const pathOf = (r: string | { url: string }) => new URL(typeof r === "string" ? r : r.url, ORIGIN).pathname;

function load(stored: Record<string, string[]>) {
  const listeners: Record<string, (e: unknown) => void> = {};
  const held = new Map(Object.entries(stored));
  const caches = {
    keys: async () => [...held.keys()],
    delete: async (k: string) => held.delete(k),
    open: vi.fn(),
    match: async (r: string | { url: string }, opts?: { cacheName?: string }) => {
      for (const [name, paths] of held) if ((!opts?.cacheName || opts.cacheName === name) && paths.includes(pathOf(r))) return `${name}:${pathOf(r)}`;
      return undefined;
    },
  };
  const self = {
    addEventListener: (type: string, fn: (e: unknown) => void) => void (listeners[type] = fn),
    location: { origin: ORIGIN },
    clients: { claim: vi.fn() },
  };
  const network = vi.fn(async (r: { url: string }) => `network:${pathOf(r)}`);
  new Function("self", "caches", "URL", "Response", "fetch", source)(self, caches, URL, Response, network);
  const get = async (path: string) => {
    let answer: unknown;
    listeners.fetch({ request: { method: "GET", mode: "cors", url: ORIGIN + path }, respondWith: (p: unknown) => void (answer = p) });
    return answer;
  };
  const activate = async () => {
    let done: unknown;
    listeners.activate({ waitUntil: (p: unknown) => void (done = p) });
    await done;
    return [...held.keys()];
  };
  return { get, activate };
}

const stored = () => ({
  "ala-eh-static-v1": ["/assets/Old-1.js"],
  "ala-eh-static-v2": ["/assets/Page-2.js", "/logo.png", "/about.txt"],
  "ala-eh-api-v1": ["/api/x"],
  "ala-eh-static-v3": ["/assets/Page-3.js", "/logo.png"],
});

describe("service worker cache across versions", () => {
  it("keeps the current and the previous version when it takes over, and nothing older", async () => {
    expect(await load(stored()).activate()).toEqual(["ala-eh-static-v2", "ala-eh-static-v3"]);
  });

  it("still serves a page file of the previous version, which the server no longer has", async () => {
    const { get } = load(stored());
    expect(await get("/assets/Page-3.js")).toBe("ala-eh-static-v3:/assets/Page-3.js");
    expect(await get("/assets/Page-2.js")).toBe("ala-eh-static-v2:/assets/Page-2.js");
    expect(await get("/assets/Unknown-9.js")).toBe("network:/assets/Unknown-9.js");
  });

  it("takes everything without a hashed name from the current version only", async () => {
    const { get } = load(stored());
    expect(await get("/logo.png")).toBe("ala-eh-static-v3:/logo.png");
    expect(await get("/about.txt")).toBe("network:/about.txt");
  });
});
