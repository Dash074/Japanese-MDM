# Deployment guide — Fude

How Fude is hosted, what each piece needs, and how to ship and roll back. Owner actions are listed separately in [OWNER-TODO.md](OWNER-TODO.md).

## 1. Architecture in production

| Piece | Where it runs | Notes |
|---|---|---|
| Web app (React SPA + service worker) | **Vercel**, static hosting | `npm run build` → `dist/`. No server code. All handwriting analysis runs in the browser. |
| Kanji data (`/data/kanji.json`, 482 KB) | Vercel, same origin | Built from KANJIDIC2 + KanjiVG and committed. Rebuild with `npm run data:fetch && npm run data:build`. |
| Accounts + sync (optional) | **Supabase** (Postgres + Auth) | Without the `VITE_SUPABASE_*` variables, the app runs local-only (browser storage) and hides sign-in. |
| File storage | none | Raw pen data stays in the browser's IndexedDB and in the `attempts.strokes` column. No object storage is needed. |

**Why Vercel:** it's a static Vite app, `vercel.json` is already set up (rewrites, CSP and caching headers), you get preview deploys per pull request, and HTTPS is automatic. Netlify or Cloudflare Pages would also work if `vercel.json`'s rewrites and headers are translated. The free (Hobby) tier is enough for a study-size audience. **Caveat:** Vercel's Hobby tier is for non-commercial use only.

## 2. Environment variables

Set these in Vercel for **Production** and **Preview**. Only `VITE_*` variables reach the browser, and both of these are safe to be public.

| Variable | Value | Required |
|---|---|---|
| `VITE_SUPABASE_URL` | `https://<project-ref>.supabase.co` | for accounts/sync |
| `VITE_SUPABASE_ANON_KEY` | the project's publishable (anon) key | for accounts/sync |
| `VITE_AUTH_GOOGLE` | `true` once Google is enabled in Supabase | optional |

Never add `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF` or any service-role key to Vercel. They are for local admin scripts only.

Node: `package.json` → `engines.node` is `>=22 <25`. CI uses Node 22.

## 3. Database (Supabase)

- **Schema:** `supabase/migrations/*.sql`, applied in filename order. All 7 migrations are applied to the live project (latest: `20261204000000_sync_integrity.sql`).
- **Apply a new migration:** `npx tsx scripts/db-query.ts supabase/migrations/<file>.sql`. This needs `SUPABASE_ACCESS_TOKEN` and `SUPABASE_PROJECT_REF` in `.env`. After revoking the token, use the Supabase SQL editor or the Supabase CLI instead.
- **Verify after any schema change:**
  - `npm run db:query supabase/tests/rls.sql`: every row must show the expected value or "blocked (good)".
  - `npm run test:sync`: all ✓.
- **Security model:**
  - Row-level security is on for every table. Clients can read only their own rows.
  - Attempts, error stats and confusions are written only through the `record_attempts` function, which checks size limits and keeps them idempotent.
  - Cards go through `upsert_cards`, where the latest review wins.
- **Backups:** the Supabase free tier has no point-in-time recovery. Export what you need before risky changes. Upgrade to Pro if the study data matters.

## 4. Auth configuration (Supabase dashboard → Authentication)

1. **URL configuration:**
   - **Site URL:** the production URL, e.g. `https://<app>.vercel.app` or your custom domain.
   - **Redirect URLs:**
     - Add `https://<app>.vercel.app/**` and your custom domain (`https://<domain>/**`).
     - Keep `http://localhost:5173/**` for development.
     - For preview deploys, add the specific preview URLs you use. Don't add a wildcard `*.vercel.app`: that would let any Vercel site receive your users' sign-in links.
2. **Email:**
   - The built-in mailer allows only about 2 emails per hour for the whole project. Set up custom SMTP (*Emails → SMTP settings*, e.g. Resend or Brevo), then raise *Rate limits → email*.
3. **Google (optional):**
   - Create an OAuth client in Google Cloud with the redirect `https://<project-ref>.supabase.co/auth/v1/callback`.
   - Enable the provider in Supabase.
   - Set `VITE_AUTH_GOOGLE=true` in Vercel and redeploy.

## 5. HTTPS, domain, headers

- **HTTPS:** automatic on Vercel, including custom domains. Vercel adds HSTS.
- **Custom domain:** *Vercel → Project → Domains*. Then add it to the Supabase Site URL and Redirect URLs (§4).
- **Security headers** come from `vercel.json`:
  - A strict CSP: `script-src 'self'`, so there can be no inline scripts. That's why the theme bootstrap is the external file `/theme-init.js`.
  - Also `nosniff`, a Referrer-Policy and a Permissions-Policy.
  - If you move away from `*.supabase.co`, or add analytics or fonts from new origins, update `connect-src` / `font-src`.
- **Caching:**
  - `/assets/*`: `immutable`, 1 year (content-hashed file names).
  - `/data/*`: 1 h, must-revalidate.
  - `/sw.js`: `no-cache`, so a new service worker is picked up promptly.

## 6. Release procedure

1. On `develop`, run every check:
   ```
   npm ci
   npm run lint && npm run typecheck && npm test && npm run build
   npm run e2e
   ```
2. Open a pull request `develop` → `main`. CI (`.github/workflows/ci.yml`) runs the same checks plus the end-to-end tests.
3. Merge. Vercel deploys `main` to production; every PR gets a preview URL.
4. **Smoke test production:**
   - Open the site on a phone and a tablet.
   - Practise one kanji.
   - Sign in, then check that *Settings (gear icon) → Sync now* shows "Synced".
   - Reload offline (airplane mode): practice still works.
5. **Service worker:**
   - Clients pick up the new build on their next navigation. Old build files are removed from the cache automatically.
   - To force a clean cache for everyone, bump `VERSION` in `public/sw.js`.

**Rollback:** *Vercel → Deployments → (previous deployment) → Promote to Production*. Database migrations aren't rolled back automatically. Write a new forward migration if a schema change has to be undone.

## 7. Production performance (measured 2026-12-04)

- JS: 397 KB minified / **123 KB gzipped**, a single chunk. CSS: 4.4 KB gzipped.
- Kanji data: 482 KB, cached by the service worker after the first visit.
- Analysis: about 5 ms p95 per attempt, on the device itself.
- Optional improvement (not done, size not measured): lazy-load the Supabase client to take it off the first load.
