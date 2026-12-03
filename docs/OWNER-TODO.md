# Owner to-do: what only you can do

These steps need your accounts, devices or decisions. Details are in [deployment.md](deployment.md).

## Before going live
- [ ] **Push the code:** create a GitHub repo, then `git remote add origin <url> && git push -u origin main develop`. CI runs automatically.
- [ ] **Vercel:** *New Project → import the repo*. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (Production + Preview). Deploy.
- [ ] **Supabase → Authentication → URL configuration:** set *Site URL* to the Vercel URL and add `https://<app>.vercel.app/**` to *Redirect URLs*. (Sign-in redirects to localhost until you do this.)
- [ ] **Email sign-in at study scale:** set up custom SMTP (e.g. Resend or Brevo) under *Authentication → Emails*, then raise the email rate limit. The built-in mailer sends about 2 emails per hour.
- [ ] **Revoke the Supabase access token** (`SUPABASE_ACCESS_TOKEN` in `.env`) at supabase.com → Account → Access Tokens, once no more schema changes are planned.

## Optional
- [ ] Google sign-in: create an OAuth client, enable it in Supabase, set `VITE_AUTH_GOOGLE=true` in Vercel.
- [ ] Custom domain: add it in Vercel, then add it to the Supabase Site URL / Redirect URLs.
- [ ] Supabase Pro, if you need backups of the study data. The free tier has no point-in-time restore.
- [ ] Vercel's Hobby tier is non-commercial only. Use Pro if Fude becomes commercial.

## Testing only you can do
- [ ] Real pens: iPad + Apple Pencil, Windows + Wacom/XP-Pen/Huion, an Android stylus. Use *Settings → Pen test*, and try writing with your palm resting on the screen. Try each *Pen assist* level in Trace (magnetic pull and stroke finishing) and pick the best default (now Medium).
- [ ] Click a real sign-in email on a phone and check that *Settings → Sync now* shows "Synced".
- [ ] Real handwriting data: 30+ attempts each → *Settings → Export JSON* → `npx tsx scripts/import-fixtures.ts <file> --writer <name>` → label → `npm run evaluate`.

## Decisions waiting for you
1. **Lenient grading:** add a "stroke shape" error so that, e.g., a V drawn for 一 isn't marked correct?
2. **Reset:** should "Reset all progress" also delete the cloud data, or be labelled "this device only"? (Today the next sync brings cloud data back.)
3. **Shared devices:** on sign-out, clear local data automatically, or keep it? (Today it's kept; a different account signing in is now blocked from syncing until the person chooses.)
4. **Major upgrades** to clear the remaining advisories: react-router 7, vite 8, vitest 5, fast-xml-parser 5. None of them is exploitable in the app as built today.
5. **Presentation:** slides 9–13 describe CNN/XGBoost/SM-2/LLM features the code doesn't have. The app uses rule-based matching and FSRS.
