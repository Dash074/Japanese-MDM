# Engineering report — audit and hardening, December 2026

Branch `fix/engineering-audit`, on top of `develop` (not yet merged). Approved scope: roadmap phases 1–4 and a Settings gear icon. The pen-stabilization proposal and the other product decisions are **not** implemented; they are waiting for approval (§8).

## 1. Starting point

**What already worked:**
- Lint and typecheck were clean, and 176 unit tests passed.
- End-to-end tests: 23 passed, 1 failed on a timeout and passed when re-run alone. One more is opt-in only.
- Database access rules were correct, the security policy was strict, and there were no secrets in git history.

**What the audit found** (frontend, backend/security and QA reviews, then a lead review of the drawing pipeline):
- **P0, deployment blockers** (account configuration only):
  - Production sign-in redirects to localhost.
  - The built-in mailer's rate limit is too low for a study.
- **P1, major bugs:**
  - A resting palm corrupts and splits pen strokes.
  - `/practice` wipes the result right after Check.
  - Any screen error blanks the whole app.
  - Settings can't be reached from the interface.
  - Account data leaks between users on a shared device.
  - Sync downloads all raw pen data every minute.
  - The CI end-to-end job would fail without a `.env` file.
- **P2:** about 14 contained bugs in sync races, keyboard handling, theme, resize, input hardening, and dependency advisories.
- **P3:** polish: invalid link-in-button markup, re-renders, service-worker cache growth, configuration.

## 2. Bugs fixed

All fixes below are **implemented and verified**. "Live" means checked against the real Supabase project.

| Area | Fix | Verified by |
|---|---|---|
| Pen input | Only the pointer that started a stroke can extend or end it. A pen takes over from a palm. Pen hover keeps palm rejection active. A cancelled touch is discarded. | 3 end-to-end tests that fail on the old code and pass now, plus a browser reproduction |
| Canvas | Strokes rescale when the canvas resizes, and the ink recolours when the theme changes | end-to-end tests (fail on old, pass on new) |
| `/practice` | The chosen kanji is pinned in the URL | end-to-end test |
| Crashes | Per-screen error boundary; drill links are validated | unit and end-to-end tests |
| Data load | Error message with Retry; a failed load is not cached | end-to-end test |
| Keyboard | Esc can't be used to retry in Review; Enter no longer hijacks focused controls | end-to-end tests (fail on old) |
| Level notice | Compares the stored level before and after the attempt | journey end-to-end test |
| Analyzer | Drops non-finite input (an Infinity coordinate used to hang it); clamps negative durations; a zero duration can't earn Easy; long strokes no longer overflow the stack | 24 unit tests |
| Data | 本's meaning `true` was stored as a boolean; now text (exactly one value changed) | unit test plus a diff of the rebuilt data |
| Sync: accounts | Local data records its owner. Another account signing in pauses sync and asks. | unit test against a fake Supabase client |
| Sync: pulls | Downloads only rows changed since the last sync, only the needed columns, in pages; raw pen data is never downloaded | unit tests and live sync test |
| Sync: races | A card or grade changed during an upload stays pending; a late grade reaches the server | unit tests (fail when the fix is removed), live checks |
| Sync: cards | An older card can't overwrite a newer one (enforced on the server) | live checks |
| Database | Batch and size limits; attempts and counters are read-only to clients (written only by the server function); faster access-rule checks | live access-rule tests 25/25 |
| Multiple tabs | Tabs stay in step; one tab no longer overwrites another's attempts | browser check (fails without the fix) |
| Reset | Also clears raw pen data on the device | code review |
| Service worker | Caches the app's code on install, removes old builds, never stores error pages | PWA end-to-end tests |
| Theme flash | An external `theme-init.js` applies the saved theme while the page loads | PWA end-to-end test |
| CI | Runs without `.env`; read-only permissions; slow drawing tests given more time | full end-to-end run |
| Dependencies | 12 packages upgraded within their major versions; the supabase-js advisory fixed at 2.50, chosen to keep the bundle small | `npm audit` |
| UI polish | Navigation buttons are real links; narrow data selectors; header fits 320 px; larger tap targets; readable level label; accurate empty state; back links; Router v7 flags | screens and accessibility end-to-end tests |

## 3. Features completed (within the existing scope)

- **Settings is reachable** from a gear icon in the header. This was approved.
- **Shared-device choice:** a clear "use this device for <account>" option, so one account's data isn't mixed into another's.

## 4. Architectural changes

None to the overall structure. Two database changes:
- **`upsert_cards`:** a new server function, where the latest review wins.
- **`record_attempts`:** now runs with elevated rights (`SECURITY DEFINER`) so clients can be read-only on those tables.

Both are in migration `20261204000000_sync_integrity.sql`, which is **applied to the live project**.

## 5. Tests run (actual results, 2026-12-04)

| Suite | Result |
|---|---|
| `npm run lint`, `npm run typecheck` | clean |
| `npm test` (Vitest) | **210 passed** (was 176), 1 file skipped (no real-handwriting fixtures yet) |
| `npx playwright test` (desktop, mobile, PWA) | **35 passed, 1 skipped** (live two-device test, opt-in). The 2 PWA tests added afterwards also pass (`offline` 4/4). |
| `npm run db:query supabase/tests/rls.sql` (live) | **25/25** (was 13) |
| `npm run test:sync` (live) | **14/14** (was 9) |
| `npm run evaluate` / `npm run robustness` | Accuracy unchanged: every F1 score is the same, with 0% false alarms on clean attempts. p95 analysis time is 3.5–5 ms, varying with machine load. |
| `npm run build` | 397 KB JS / **123 KB gzipped** (was 117) |

## 6. Performance and security

- **Bandwidth:** sync no longer downloads every attempt with its raw pen data each minute, only what changed.
- **Rendering:**
  - Heavy pages re-render only when their own data changes.
  - The ink colour is looked up once per redraw instead of on every pointer move.
- **Database:**
  - Client write access is reduced.
  - Input limits are enforced in the database.
  - The functions are callable by signed-in users only.
- **Dependencies:** production advisories went from 6 (4 high) to 2, both in react-router 6 and fixed only in version 7. Neither is exploitable here: the app never passes user-controlled paths to links or navigation, and it has no server-side rendering.

## 7. Remaining issues and limitations

- **Deployment (owner):** Vercel project, Supabase sign-in URLs, email (SMTP), token revocation. See [OWNER-TODO.md](OWNER-TODO.md).
- **Not verified on real hardware:** palm rejection with a physical Apple Pencil, Wacom or Android stylus. Only synthetic pointer events were tested.
- **Shared-device sign-out:** when no new account signs in, the previous user's local data stays visible to the next person using the device. This depends on decision 3 below.
- **"Reset" while signed in:** the next sync brings the data back from the cloud. This depends on decision 2.
- **Grading:** some clearly wrong stroke shapes are graded correct (no "shape" error type). This depends on decision 1.
- **Dev-only advisories:** vite, vitest, esbuild and fast-xml-parser have advisories that need major upgrades. They affect the local dev server, test runner and data build only, not the shipped app.
- **Real-handwriting evaluation:** still waiting for recorded samples.

## 8. Changes waiting for your approval

1. A stroke-shape error type (re-run the evaluations afterwards).
2. What Reset means: this device only, or the cloud too.
3. What happens to local data on sign-out.
4. Pen stabilization:
   - Layers 1–3: pressure smoothing, a speed-adaptive 1€ filter, and smooth curve rendering.
   - An Off/Low/Medium/High setting.
   - *Update: layers 1–3 and the setting were approved and implemented on 2026-12-04 (branch `feat/practice-pen`). The optional extras were not.*
   - Optional extras: predicted-position rendering and a "lazy brush".
   - Aim assist is not recommended for graded writing.
5. Major dependency upgrades: react-router 7, vite 8, vitest 5, fast-xml-parser 5.
6. Optional: lazy-load the Supabase client to shrink the first load.

## 9. Deployment instructions

See [deployment.md](deployment.md). In short:
1. Push to GitHub.
2. Import into Vercel and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
3. Set the Supabase Site URL and Redirect URLs to the deployed address.
4. Set up email (SMTP).
5. Smoke test on a phone and a tablet.
6. Revoke the access token.
