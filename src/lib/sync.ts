import type { StoredCard } from "../core/scheduler";
import type { ErrorType } from "../core/types";
import type { AttemptLog, GuideLevel } from "./progress";
import { useProgress } from "./progress";
import { clearStrokes, encode, loadStrokes } from "./strokeStore";
import { supabase } from "./supabase";

/* ---------- Pure row mapping (unit-tested) ---------- */

export type AttemptRow = {
  client_id: string; kanji: string; mode: string; level: string; device: string; best_match: string;
  score: number; errors: string[]; strokes: number; ms: number; hesitation_ms: number;
  auto?: number; grade?: number; at: number; group?: string; raw?: unknown;
};

export const toAttemptPayload = (e: AttemptLog, raw?: unknown): AttemptRow => ({
  client_id: e.id, kanji: e.kanji, mode: e.mode, level: e.level, device: e.device, best_match: e.bestMatch,
  score: e.score, errors: e.errors, strokes: e.strokes, ms: e.ms, hesitation_ms: e.hesitationMs,
  auto: e.auto, grade: e.grade, at: e.at, group: e.group, ...(raw ? { raw } : {}),
});

type DbAttempt = {
  client_id: string; kanji: string; mode: string; guide_level: string; device: string; best_match: string;
  score: number; errors: string[]; stroke_count: number; duration_ms: number; hesitation_ms: number;
  auto_rating: number | null; final_rating: number | null; client_created_at: string; study_group?: string | null;
  updated_at?: string;
};

/** Columns the app reads back. Deliberately excludes `strokes` (raw pen data is upload-only). */
export const ATTEMPT_COLUMNS =
  "client_id,kanji,mode,guide_level,device,best_match,score,errors,stroke_count,duration_ms,hesitation_ms,auto_rating,final_rating,client_created_at,study_group,updated_at";
export const CARD_COLUMNS =
  "kanji,guide_level,due,stability,difficulty,elapsed_days,scheduled_days,reps,lapses,state,last_review,updated_at";

export const fromAttemptRow = (r: DbAttempt): AttemptLog => ({
  id: r.client_id, kanji: r.kanji, at: Date.parse(r.client_created_at), errors: r.errors as ErrorType[],
  bestMatch: r.best_match, mode: r.mode as AttemptLog["mode"], level: r.guide_level as GuideLevel, device: r.device,
  score: r.score, strokes: r.stroke_count, ms: r.duration_ms, hesitationMs: r.hesitation_ms,
  auto: (r.auto_rating ?? undefined) as AttemptLog["auto"], grade: (r.final_rating ?? undefined) as AttemptLog["grade"],
  ...(r.study_group ? { group: r.study_group as AttemptLog["group"] } : {}),
  synced: true,
});

type DbCard = {
  kanji: string; guide_level: string; due: string; stability: number; difficulty: number; elapsed_days: number;
  scheduled_days: number; reps: number; lapses: number; state: number; last_review: string | null;
  updated_at?: string;
};

export const toCardRow = (user_id: string, kanji: string, c: StoredCard, level: GuideLevel) => ({
  user_id, kanji, guide_level: level, due: new Date(c.due).toISOString(), stability: c.stability,
  difficulty: c.difficulty, elapsed_days: c.elapsed_days, scheduled_days: c.scheduled_days, reps: c.reps,
  lapses: c.lapses, state: c.state, last_review: c.last_review ? new Date(c.last_review).toISOString() : null,
  updated_at: new Date().toISOString(),
});

export const fromCardRow = (r: DbCard): StoredCard => ({
  due: Date.parse(r.due), stability: r.stability, difficulty: r.difficulty, elapsed_days: r.elapsed_days,
  scheduled_days: r.scheduled_days, reps: r.reps, lapses: r.lapses, state: r.state,
  last_review: r.last_review ? Date.parse(r.last_review) : undefined,
});

/** Attempts ready to upload: review attempts wait for their grade (or 5 minutes). */
export function pendingAttempts(log: AttemptLog[], now = Date.now()): AttemptLog[] {
  return log.filter((e) => !e.synced && (e.mode !== "review" || e.grade !== undefined || now - e.at > 5 * 60_000));
}

/* ---------- Sync runner ---------- */

export type SyncStatus = {
  state: "off" | "idle" | "syncing" | "error";
  lastSync?: number;
  message?: string;
  /** This device holds another account's progress: sync is paused until the learner decides. */
  conflict?: boolean;
};
let status: SyncStatus = { state: supabase ? "idle" : "off" };
const listeners = new Set<(s: SyncStatus) => void>();
const emit = (s: SyncStatus) => {
  status = s;
  listeners.forEach((l) => l(s));
};
export const getSyncStatus = () => status;
export const onSyncStatus = (l: (s: SyncStatus) => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

let running: Promise<void> | null = null;

/** Push pending attempts + changed cards, then pull anything newer from other devices. */
export function syncNow(): Promise<void> {
  if (!supabase) return Promise.resolve();
  return (running ??= run().finally(() => (running = null)));
}

/** Rows a page of a pull returns (PostgREST's default max-rows is 1000). */
const PAGE = 1000;
/** Newest attempts fetched on a device's first pull (matches the local log limit). */
const FIRST_PULL = 2000;
/** Re-read this much before the cursor: rows committed late with an earlier timestamp aren't missed. */
const OVERLAP_MS = 2 * 60_000;

const back = (iso: string, ms: number) => new Date(Date.parse(iso) - ms).toISOString();
const newest = (rows: { updated_at?: string }[], prev?: string) =>
  rows.reduce<string | undefined>((m, r) => (r.updated_at && (!m || r.updated_at > m) ? r.updated_at : m), prev);

type Db = NonNullable<typeof supabase>;

/** Rows changed since `since` (with overlap), oldest first, paged; or the newest `first` rows when there is no cursor. */
export async function pullChanged<T extends { updated_at?: string }>(
  db: Db, table: "attempts" | "cards", columns: string, since: string | undefined, first: number,
): Promise<T[]> {
  if (!since) {
    const { data, error } = await db.from(table).select(columns).order("updated_at", { ascending: false }).limit(first);
    if (error) throw error;
    return (data ?? []) as unknown as T[];
  }
  const out: T[] = [];
  let from = back(since, OVERLAP_MS);
  for (let page = 0; page < 50; page++) {
    const { data, error } = await db.from(table).select(columns).gte("updated_at", from).order("updated_at").limit(PAGE);
    if (error) throw error;
    const rows = (data ?? []) as unknown as T[];
    out.push(...rows);
    const last = rows.at(-1)?.updated_at;
    if (rows.length < PAGE || !last || last === from) break;
    from = last;
  }
  return out;
}

async function run() {
  const db = supabase!;
  const { data: auth } = await db.auth.getUser();
  const user = auth.user;
  if (!user || !navigator.onLine) return;

  // Shared device: never mix one account's local progress into another's cloud data.
  const owner = useProgress.getState().owner;
  if (owner && owner !== user.id) {
    emit({
      ...status, state: "error", conflict: true,
      message: "This device has progress from a different account. Sync is paused.",
    });
    return;
  }
  if (!owner) useProgress.getState().setOwner(user.id);

  emit({ ...status, state: "syncing", conflict: false });
  try {
    // 1. Attempts. Only an attempt whose grade hasn't changed since it was sent is marked synced,
    //    so a grade given mid-upload is re-sent (the server stores late grades).
    const pending = pendingAttempts(useProgress.getState().log);
    for (let i = 0; i < pending.length; i += 200) {
      const batch = pending.slice(i, i + 200);
      const raws = await Promise.all(batch.map((e) => loadStrokes(e.id)));
      const payload = batch.map((e, k) => toAttemptPayload(e, raws[k] ? encode(raws[k]!) : undefined));
      const { error } = await db.rpc("record_attempts", { batch: payload });
      if (error) throw error;
      useProgress.getState().markSynced(batch.map((e) => e.id), Object.fromEntries(batch.map((e) => [e.id, e.grade])));
    }

    // 2. Cards, built from the *current* state (not a snapshot from before the awaits above).
    //    The server keeps whichever card has the later review. A card changed during the upload stays dirty.
    const s = useProgress.getState();
    const sent = s.dirtyCards
      .filter((k) => s.cards[k])
      .map((k) => ({ k, card: s.cards[k], level: s.kanji[k]?.level ?? ("trace" as GuideLevel) }));
    if (s.dirtyCards.length) {
      if (sent.length) {
        const rows = sent.map(({ k, card, level }) => toCardRow(user.id, k, card, level));
        const { error } = await db.rpc("upsert_cards", { cards: rows });
        if (error) throw error;
      }
      const now = useProgress.getState();
      const orphans = s.dirtyCards.filter((k) => !s.cards[k]);
      const done = sent.filter(({ k, card, level }) => now.cards[k] === card && (now.kanji[k]?.level ?? "trace") === level);
      useProgress.getState().clearDirty([...orphans, ...done.map((d) => d.k)]);
    }

    // 3. Pull what changed on other devices since the last pull (raw pen data is never downloaded).
    const cursor = useProgress.getState().pulledAt;
    const [cards, attempts] = await Promise.all([
      pullChanged<DbCard>(db, "cards", CARD_COLUMNS, cursor?.cards, 1000),
      pullChanged<DbAttempt>(db, "attempts", ATTEMPT_COLUMNS, cursor?.attempts, FIRST_PULL),
    ]);
    useProgress.getState().mergeRemote(
      Object.fromEntries(cards.map((r) => [r.kanji, fromCardRow(r)])),
      attempts.map(fromAttemptRow),
      Object.fromEntries(cards.map((r) => [r.kanji, r.guide_level as GuideLevel])),
    );
    useProgress.getState().setPulledAt({ cards: newest(cards, cursor?.cards), attempts: newest(attempts, cursor?.attempts) });
    emit({ state: "idle", lastSync: Date.now() });
  } catch (e) {
    emit({ ...status, state: "error", message: e instanceof Error ? e.message : String(e) });
  }
}

/**
 * Resolve a shared-device conflict in favour of the signed-in account: this device's local
 * progress and raw pen data (from the other account) are deleted, then the account's cloud
 * progress is downloaded.
 */
export async function adoptDeviceForAccount(): Promise<void> {
  const { data } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
  if (!data.user) return;
  useProgress.getState().reset();
  await clearStrokes();
  useProgress.getState().setOwner(data.user.id);
  emit({ state: "idle" });
  await syncNow();
}

/** Start background sync: on sign-in, when coming back online, and every 60 s. */
export function startSync() {
  if (!supabase) return () => {};
  const { data } = supabase.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_IN" || event === "INITIAL_SESSION") void syncNow();
  });
  const online = () => void syncNow();
  window.addEventListener("online", online);
  const timer = window.setInterval(() => void syncNow(), 60_000);
  return () => {
    data.subscription.unsubscribe();
    window.removeEventListener("online", online);
    window.clearInterval(timer);
  };
}
