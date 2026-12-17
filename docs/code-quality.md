# Code quality: clean, organized, no spaghetti

**Applies when:** writing, changing or reviewing any code (`server/` and `client/`).

## Principles
- **Simple over clever.** If it needs a long explanation, simplify it.
- **One job per function/component.** Functions under ~30 lines, files under ~300; past that, split by responsibility. (Some existing files are bigger; don't make them worse, and split when you are already changing them heavily.)
- **No duplication.** Extract on the third repeat, not earlier. Look for an existing helper in `utils/` first.
- **Flat flow.** Early returns, max ~3 nesting levels.
- **No dead code.** Delete unused functions, imports, variables, CSS and commented-out code. Git keeps history.
- **No speculative features.** Build what was asked.
- **Change only what the task needs.** No drive-by reformatting.

## Comments: few and simple
- Default is no comment. Comment only the *why* (business rule, workaround, MySQL/Prisma quirk), one short line.
- No banners, changelog or author comments. No `TODO`/`FIXME` without a reason.

```ts
// Bad: restates the code
// loop through rows and add the totals

// Good: non-obvious reason
// Sum in rounded steps so the footer matches the Consolidated GRAND TOTAL
```

## Naming
- `camelCase` variables/functions, `PascalCase` components and types. Components and pages in `PascalCase.tsx`; everything else `camelCase.ts`.
- Booleans read as questions: `isLowStock`, `hasPending`. No single-letter names except trivial indexes.

## Server (Express + Prisma + MySQL)
- Layers, one direction: `routes/` -> `controllers/` -> `services/` -> `repositories/` -> Prisma. Routes only wire a URL to a controller. Controllers validate (zod) and shape the response. Business rules live in `services/`, never in routes or controllers. Services never touch `req`/`res`. See `server/ARCHITECTURE.md`.
- Errors are `HttpError` with the right status (400/401/403/404/409/422); no bare `throw new Error` for a user-facing case.
- Access is decided on the server. A new role or route must be added to `middleware/auth.ts` rules deliberately; the client hiding a tab is not security. Movement roles and the auditor are refused everything not listed.
- Every data change that people need to trace writes a change-log row (`recordChange`) in the same transaction, and calls `broadcastRealtimeEvent(SCOPES.<kind>)` after commit so other screens refresh and light their tab dot.
- Config comes from env via `config/env.ts`; a new setting also goes in `server/.env.example` with a safe placeholder. No secrets in code, never print `.env` values.
- Every schema change is an additive Prisma migration. Anything that drops, rewrites or adds a NOT NULL column with no default must be listed in `server/prisma/reviewed-migrations.json` or `npm run check:migrations` fails.

## Client (React 18 + TypeScript + Vite)
- One component per file, small and focused; reuse `components/ui.tsx`, `PageHeader`, `PageToolbar` and the grid components rather than building a second version.
- API calls only through `client/src/api/*`, never `fetch` in components. Types in `types/`.
- Pages are lazy-loaded and registered in `App.tsx`, `config/navigation.ts` (who sees the tab) and `hooks/useDocumentTitle.ts`. Roles listed in navigation must match the `ProtectedRoute` guard.
- No `any` unless unavoidable. Style with the theme tokens (`--ae-*`) in `client/src/styles/`, not hard-coded colours or scattered inline styles, so all five themes keep working.
- Local state by default; context only when distant components need it.
- Stock figures come from the server. Don't recompute totals differently from the server (use `sumRounded` the way the grids do).

## Tests
- Logic that affects stock figures, totals, roles/access or dates gets a test (`*.test.ts(x)`, vitest, next to the file). A bug fix needs a regression test that fails without the fix. Never weaken a test to make it pass.
- If you could not run a test, say so. Never claim a pass you did not see.

## Folder stays clean
- Delete dead code, old copies, scratch scripts, unused assets and unused dependencies.
- Never commit `node_modules/`, `dist/`, logs, `.env*` (except `*.example`), backups. Scratch files live outside the repo.
- Don't add packages without need, and don't download-and-run tools that aren't already in the project.
- No duplicate docs: update the existing one.

## Review yourself before finishing
1. Could a new developer follow this without asking? If not, simplify the code.
2. Leftover `console.log`, unused import, commented-out block? Remove.
3. Anything too big or doing two jobs? Split.
4. Any file that shouldn't exist anymore? Delete.
5. Did you run typecheck/tests for what you touched, and can you say honestly what you did not verify?
