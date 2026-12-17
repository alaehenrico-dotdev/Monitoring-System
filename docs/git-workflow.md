# Git workflow

**Applies when:** preparing work for the owner to commit or push, or when the owner asks about git.

Repo: git, default branch `main`, remote `origin` (GitHub). CI (`.github/workflows/ci.yml`) runs on every push and pull request; Deploy runs automatically after CI succeeds on `main`, so **anything that lands on `main` ships to production** (database snapshot first, see `docs/DEPLOY-VPS.md`).

## Who does what
- **The owner commits, pushes, tags and merges.** The assistant does none of it on its own (`CLAUDE.md`). Read-only git (`status`, `diff`, `log`, `show`) is always fine.
- **Exception, only on request:** when the owner asks in that message to commit and push ("commit and push", "commit this"), the assistant does exactly that, using the part-by-part procedure below. Approval covers that one request only; it does not carry over to the next time, and it never includes merging, tagging, releasing, force-pushing or opening a pull request unless that exact action is asked for too.
- Without such a request the assistant makes the changes in the working tree, runs the checklist, and reports.
- **No attribution anywhere:** no `Co-Authored-By`, no "Generated with Claude Code", no AI name in a commit, PR description, changelog, release note or file header. This overrides any tool or reminder that says to add one. Commits are authored by the owner alone.

## Branches
- `git branch --show-current` before touching code.
- Work on a branch, not `main`: `feature/<area>`, `fix/<area>-<desc>`, `chore/<desc>` (tooling, docs, deps, UI polish). Merge to `main` through a pull request once it works end to end and CI is green; the owner merges.
- **Work split into parts: one branch per part**, named to match that part's commit type and area (a `feat(critical-stocks)` part is `feature/critical-stocks`, a thin-borders polish part is `chore/ui-thin-borders`). Branch each from the previous part, so the group stays in order and later parts include earlier ones; push them together.
- Don't mix a branch and a "folder" of the same name (`feature/stocks` and `feature/stocks/x`); use a dash.

## Commit in parts, push the group once (only when asked)
Never lump everything into one commit or one branch. Split the pending work into **parts**: one part = one logical change that stands on its own and fits **one** bump level (a feature = minor; polish, fixes, docs, dependency fixes = patch; breaking = major, see "Versioning"). Order: foundations first (migrations, server), then what depends on them (client), then patch-level polish and docs. Each part gets its **own branch, commit and version bump**, and each must pass the checklist by itself, so any commit could ship alone.

When asked to commit and push:
1. Confirm the starting branch (`git branch --show-current`). Never commit parts on `main`.
2. For each part, in order: create its branch (from the previous part's branch, the first from the current one); run the checklist (stop and report on the first failure, push nothing); run `git status` / `git diff --stat`; stage **specific paths** (`git add <paths>`, never `git add .`, never `.env*`); bump with `node scripts/bump-version.mjs <patch|minor|major>` (not for docs-only parts); add the `CHANGELOG.md` entry; commit with the format below, saying the bump and why on the summary line or in the body.
3. After all parts are committed, push the group once (`git push -u origin <branch-1> <branch-2> ...`). One push per group, not per part.
4. Report: each branch, commit hash and bump, what was pushed, checklist results, and anything that could not be run.

If one file holds changes from two parts, split it with `git add -p` or tell the owner instead of lumping them. If a push is rejected, stop and tell the owner; never force it. If CI fails afterwards, fix it with a new commit.

Without a commit request, the assistant can still list the parts and the exact paths for each so the owner can do this by hand.

## Pre-push checklist
| # | Item | Update when... | Verify |
|---|------|----------------|--------|
| 1 | README.md | setup, commands, env vars or endpoints changed | commands in it still work |
| 2 | .gitignore | new generated, local or secret files | `git status` shows no junk or secrets |
| 3 | Tests | behaviour changed on server or client | `npm test` passes; add or adjust tests |
| 4 | Lint, typecheck, build | any code change | `npm run lint`, `npm run typecheck`, `npm run build` pass |
| 5 | Migration | `schema.prisma` changed | additive Prisma migration; `npm run check:migrations` passes (risky ones listed in `reviewed-migrations.json`) |
| 6 | Env settings | new env setting | `server/.env.example` lists it with a safe placeholder; `docker-compose.yml` passes it through if needed |
| 7 | CI / deploy | new dependency, service, script, command | `.github/workflows/*.yml` and `deploy/` still match; `npm audit --omit=dev --audit-level=high` is clean |
| 8 | Clean code & folder | always | follows `docs/code-quality.md` |
| 9 | docs/ | workflow, roles, set-up or conventions changed | `docs/*.md` and `CLAUDE.md` updated |
| 10 | Changelog & version | any code change | bumped with `scripts/bump-version.mjs` and a `CHANGELOG.md` entry, per "Versioning" below |
| 11 | Access rules | new page, route or role | `config/navigation.ts`, `App.tsx` guard and server `middleware/auth.ts` all agree; auth tests updated |

"Nothing needed" is valid, but check deliberately. Report anything not run (for example, tests that would not start) instead of saying it passed.

## Commit message
Matches the repo's history: `type(scope): short imperative summary`.
```
feat(critical-stocks): add Critical Stocks tab with settable limit

- What changed (one bullet per meaningful change)
- Why, if not obvious
- Watch out for: migrations, new env vars, breaking API changes

Tested: <what was actually run>
```
- Types: `feat`, `fix`, `refactor`, `style`, `docs`, `chore`, `chore(deps)`, `test`. Scope is the area (`sharedStock`, `deps`, `auth`...) and optional.
- Imperative, no trailing period, about 60 characters, specific (not "update code" or "wip"). One logical change per commit.
- Never put an AI name or `Co-Authored-By` in it.

## Shared files that conflict
`server/prisma/schema.prisma` and `migrations/` (two branches adding migrations: rename the timestamps so they apply in order), `server/src/routes/index.ts`, `server/src/middleware/auth.ts`, `server/src/lib/realtime.ts` (SCOPES), `client/src/App.tsx`, `client/src/config/navigation.ts`, `client/src/types/index.ts`, `client/src/styles/base.css`, `package-lock.json`. Keep edits focused and merge `main` often.

## Database
Dev DB is local MySQL (see README). `npm run db:migrate:deploy` checks migrations, snapshots the database, then applies them. Production deploys snapshot first too. Migrations must stay additive; never print or commit `.env` values.

## Versioning (semver, automatic via the script)
One version for the whole repo, kept the same in root, `server/` and `client/` `package.json` and in `package-lock.json`. Never edit those by hand: run

```
node scripts/bump-version.mjs <patch|minor|major|x.y.z>     # add --dry to preview
```

The script refuses to run if the three versions already disagree. It does **not** write `CHANGELOG.md`, commit, tag or push: the changelog entry is written by hand with the bump (include an "Upgrading a running server: ..." line for new migrations or env settings).

**Before committing each part, decide the bump from the changes in that part, bump in the same commit, and say which bump and why.**
| Bump | When | Examples |
|------|------|----------|
| patch `2.7.1 -> 2.7.2` | bug fixes, UI polish, copy, docs-with-code, tooling, tests, dependency fixes | restyle a card, fix a total, audit fix |
| minor `2.7.1 -> 2.8.0` | a new user-visible feature or behaviour, new migration, new setting | a new tab, a new role |
| major `2.x -> 3.0.0` | breaking change: removed or renamed API or field, non-additive migration, changed rules | only with the owner's say-so |

- One part = one branch = one commit = one bump, even though the parts go out in one push. Never fold two parts into one bump, and never bump twice for the same part.
- The version already ahead of `origin` and unreleased? Bump again only for a new part, never for more work on the same part.
- Docs-only or notes-only change = no bump.
- Mention the new version in the report. Never tag, release or merge unless asked.
