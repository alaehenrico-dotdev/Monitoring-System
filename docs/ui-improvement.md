# UI improvement instructions

**Applies when:** the user asks to improve, redesign, polish, restyle or fix the look/UX of anything in `client/`.

## Skills
Invoke before editing client files: `/senior-web-engineer` and `/design-taste-frontend`. For this app's own pages, grids and rules, also `/stock-monitoring-system`.

## Project context
- React 18 + TypeScript + Vite in `client/src/`. Plain CSS in `client/src/styles/` (`base.css`, `toolbar.css`, `phone.css`, `dashboard.css`...) plus **five themes** in `styles/themes/` (glassmorphism, minimalism, neobrutalism, skeuomorphism, studio), each in light and dark.
- Colours, borders and spacing come from the `--ae-*` tokens. Reuse them; never hard-code a colour that would break in another theme.
- Current look: **minimalist and thin.** Borders are 0.5px hairlines, icons are drawn light (`THIN` in `components/icons.tsx`), and the focused row/column use a faint tint. Keep new UI the same weight; no heavy borders or chunky shadows (neobrutalism is bolder by design, but still thin).
- The grids are spreadsheet-like: Tab/Enter/arrow navigation, cells that accept `4+2` or `+2`, row and column highlight (`RowGlowScroll`). Don't break keyboard use, paste, undo/redo, selection or the cell menu.
- The API is under `/api/*`. Don't change API shapes for a visual change.
- Phones get a read-only layout (`hooks/useReadOnlyPhone`, `styles/phone.css`, `PHONE_PAGES` in `config/navigation.ts`); entry pages stay desktop-only.
- Brand: black and gold seal, red banner, "Ala Eh!" wordmark. Reuse the existing emblem and header; don't invent a new brand look.

## Rules
- Keep features working: Online/Offline entry, Consolidated, Critical Stocks, Daily Out, Audit, reports, exports (PDF, Excel, CSV), change log, realtime refresh and tab dots, printing.
- Role-based visibility stays as it is: a page one role must not see is not just hidden, the server refuses it too.
- No generic "AI look": purple gradients, emoji icons, identical rounded cards everywhere, filler copy.
- Handle loading, empty, error, long text and large numbers. Accessible: labels, visible focus (2px outline stays), contrast, keyboard use, works at the zoom levels the Zoom control offers.
- Focused changes; don't rewrite unrelated files.

## Before saying it's done
1. `npm run typecheck`, `npm run lint` and `npm test` pass for what you touched.
2. `npm run build` passes.
3. `npm run dev`, then check the affected pages in **every theme** (light and dark) and at a narrow width. `npm run e2e:themes` covers the themes if the stack is set up.
4. Summarize what changed and, plainly, anything you could not verify (a UI change you did not look at in a browser is unverified).
