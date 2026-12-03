# Fude 筆 — Tech Stack & How It Works

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 18 + TypeScript (strict), Vite, Tailwind CSS |
| State | Zustand (persisted to localStorage); raw pen data in IndexedDB |
| Handwriting input | HTML canvas + Pointer Events (pressure, tilt, coalesced samples) |
| Kanji data | KanjiVG (stroke paths) + KANJIDIC2 (readings, meanings), built into `public/data/kanji.json` |
| Analysis engine | Pure TypeScript in `src/core/`: geometry, Hungarian matching, rule-based classifiers (no ML model) |
| Spaced repetition | FSRS via `ts-fsrs` |
| Backend | Supabase: Postgres with row-level security, email sign-in, offline-first sync |
| Offline | PWA: manifest + service worker |
| Testing | Vitest (unit), Playwright (E2E, accessibility, offline), live sync/RLS scripts |
| Hosting | Vercel (`vercel.json`), GitHub Actions CI |

## How it works

1. **Write:** the learner writes a JLPT N5 kanji on the canvas with a pen, finger or mouse.
2. **Match:** strokes are normalised, resampled to 32 points and paired with the KanjiVG reference strokes. The pairing uses the Hungarian algorithm, with a rotation-aware alignment for tilted writing.
3. **Classify:** rules flag each mistake by stroke: **order, direction, count, proportion, position, ending** (pen only). The attempt is also compared against look-alike kanji to catch **confusions** such as 右 vs 左.
4. **Feedback:** wrong strokes are highlighted on the learner's writing and on the model, with a plain-language explanation.
5. **Adapt:**
   - The guide fades as the learner improves: Trace → Hint → Blank → Recall.
   - FSRS schedules reviews, graded automatically from the mistakes and the learner's speed.
   - A recommender turns repeated mistakes into targeted drills.
   - Quizzes use the kanji's real look-alikes as wrong options.
6. **Sync:** progress is saved locally first and synced to Supabase when signed in. It works offline and across devices.

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # unit tests
npm run e2e      # browser tests
```
