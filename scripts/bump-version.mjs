#!/usr/bin/env node
/* eslint-disable no-console -- a CLI: printing is its output */
// Keeps one version across the whole repo: root, server and client package.json and the
// matching entries in package-lock.json. Never edit those by hand.
//
//   node scripts/bump-version.mjs <patch|minor|major|x.y.z>
//   node scripts/bump-version.mjs patch --dry     # show the change, write nothing
//
// It does not touch CHANGELOG.md (write that entry yourself), commit, tag or push.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = process.argv[2];
const dry = process.argv.includes("--dry");

const usage = () => {
  console.error("Usage: node scripts/bump-version.mjs <patch|minor|major|x.y.z> [--dry]");
  process.exit(1);
};

const read = (file) => {
  const raw = readFileSync(join(root, file), "utf8");
  return { file, json: JSON.parse(raw), eol: raw.includes("\r\n") ? "\r\n" : "\n" };
};
const write = ({ file, json, eol }) =>
  writeFileSync(join(root, file), JSON.stringify(json, null, 2).replace(/\n/g, eol) + eol);

const packages = ["package.json", "server/package.json", "client/package.json"].map(read);
const lock = read("package-lock.json");

const current = packages[0].json.version;
const mismatched = packages.filter((p) => p.json.version !== current);
if (mismatched.length > 0) {
  console.error(`Versions disagree (root is ${current}): ${mismatched.map((p) => `${p.file} is ${p.json.version}`).join(", ")}. Fix them first.`);
  process.exit(1);
}

const [major, minor, patch] = current.split(".").map(Number);
const named = { patch: `${major}.${minor}.${patch + 1}`, minor: `${major}.${minor + 1}.0`, major: `${major + 1}.0.0` };
const next = named[arg] ?? arg;
if (!arg || !/^\d+\.\d+\.\d+$/.test(next)) usage();

if (!dry) {
  for (const p of packages) {
    p.json.version = next;
    write(p);
  }
  lock.json.version = next;
  for (const key of ["", "server", "client"]) {
    if (lock.json.packages?.[key]) lock.json.packages[key].version = next;
  }
  write(lock);
}
console.log(`${current} -> ${next}${dry ? " (dry run, nothing written)" : ""}`);
