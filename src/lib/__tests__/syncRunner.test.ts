import { vi } from "vitest";
import { newCard, review } from "../../core/scheduler";
import type { AttemptLog } from "../progress";
import { trimLog, useProgress } from "../progress";

/**
 * The sync runner against an in-memory fake of the Supabase client: account ownership,
 * mid-upload changes, late grades, incremental pulls (audit 2026-12).
 */
type Row = Record<string, unknown> & { updated_at: string };
const fake = vi.hoisted(() => ({
  user: { id: "u1" } as { id: string } | null,
  rpcCalls: [] as { name: string; args: Record<string, unknown> }[],
  onRpc: null as null | (() => void),
  tables: { attempts: [] as Row[], cards: [] as Row[] },
  queries: [] as { table: string; columns: string; gte?: string; limit?: number }[],
}));

vi.mock("../supabase", () => {
  const query = (table: "attempts" | "cards") => {
    const q = { table, columns: "", gte: undefined as string | undefined, limit: 1000, asc: true };
    const api = {
      select(c: string) { q.columns = c; return api; },
      gte(_col: string, v: string) { q.gte = v; return api; },
      order(_col: string, o?: { ascending: boolean }) { q.asc = o?.ascending ?? true; return api; },
      limit(n: number) { q.limit = n; return api; },
      then(res: (v: { data: Row[]; error: null }) => unknown) {
        fake.queries.push({ table, columns: q.columns, gte: q.gte, limit: q.limit });
        let rows = fake.tables[table].filter((r) => !q.gte || r.updated_at >= q.gte);
        rows = rows.sort((a, b) => (q.asc ? 1 : -1) * a.updated_at.localeCompare(b.updated_at)).slice(0, q.limit);
        return Promise.resolve({ data: rows, error: null }).then(res);
      },
    };
    return api;
  };
  return {
    supabase: {
      auth: { getUser: async () => ({ data: { user: fake.user } }) },
      rpc: async (name: string, args: Record<string, unknown>) => {
        fake.rpcCalls.push({ name, args });
        fake.onRpc?.();
        return { data: 1, error: null };
      },
      from: (t: "attempts" | "cards") => query(t),
    },
  };
});
vi.mock("../strokeStore", () => ({ loadStrokes: async () => undefined, encode: (x: unknown) => x, clearStrokes: async () => {} }));

const { syncNow, getSyncStatus, pullChanged, ATTEMPT_COLUMNS } = await import("../sync");
const { supabase } = await import("../supabase");

const entry = (over: Partial<AttemptLog> = {}): AttemptLog => ({
  id: "a1", kanji: "木", at: Date.UTC(2026, 9, 1), errors: [], bestMatch: "木", mode: "practice",
  level: "trace", device: "pen", score: 0.9, strokes: 4, ms: 3000, hesitationMs: 0, ...over,
});
const t = Date.UTC(2026, 9, 1);

beforeEach(() => {
  useProgress.getState().reset();
  fake.user = { id: "u1" };
  fake.rpcCalls = [];
  fake.onRpc = null;
  fake.tables = { attempts: [], cards: [] };
  fake.queries = [];
  vi.stubGlobal("navigator", { onLine: true });
});

describe("account ownership (shared devices)", () => {
  it("adopts unowned (guest) progress on first sync and uploads it", async () => {
    useProgress.setState({ log: [entry()] });
    await syncNow();
    expect(useProgress.getState().owner).toBe("u1");
    expect(fake.rpcCalls.map((c) => c.name)).toEqual(["record_attempts"]);
  });

  it("pauses sync instead of uploading another account's progress", async () => {
    useProgress.setState({ owner: "someone-else", log: [entry()], cards: { 木: newCard(t) }, dirtyCards: ["木"] });
    await syncNow();
    expect(fake.rpcCalls).toEqual([]);
    expect(fake.queries).toEqual([]);
    expect(getSyncStatus()).toMatchObject({ state: "error", conflict: true });
    expect(useProgress.getState().log[0].synced).toBeUndefined();
  });
});

describe("changes made while an upload is in flight", () => {
  it("a grade given mid-upload stays pending (and is re-sent)", async () => {
    useProgress.setState({ log: [entry({ mode: "review", at: t - 10 * 60_000 })] });
    fake.onRpc = () => {
      if (fake.rpcCalls.length === 1) useProgress.getState().grade("木", 3, t);
    };
    await syncNow();
    const e = useProgress.getState().log[0];
    expect(e.grade).toBe(3);
    expect(e.synced).toBe(false);
  });

  it("a card re-graded during the card upload stays dirty", async () => {
    useProgress.setState({ owner: "u1", cards: { 木: review(newCard(t), 3, t) }, dirtyCards: ["木"] });
    fake.onRpc = () => {
      if (fake.rpcCalls.at(-1)?.name === "upsert_cards") useProgress.getState().grade("木", 1, t + 60_000);
    };
    await syncNow();
    expect(useProgress.getState().dirtyCards).toEqual(["木"]);
  });

  it("cards go through upsert_cards (server keeps the latest review)", async () => {
    useProgress.setState({ owner: "u1", cards: { 木: review(newCard(t), 3, t) }, dirtyCards: ["木"] });
    await syncNow();
    const call = fake.rpcCalls.find((c) => c.name === "upsert_cards")!;
    expect((call.args.cards as { kanji: string }[]).map((c) => c.kanji)).toEqual(["木"]);
    expect(useProgress.getState().dirtyCards).toEqual([]);
  });
});

describe("incremental pulls", () => {
  const row = (id: string, updated: string, over: Record<string, unknown> = {}): Row => ({
    client_id: id, kanji: "木", mode: "practice", guide_level: "trace", device: "pen", best_match: "木", score: 1,
    errors: [], stroke_count: 4, duration_ms: 1000, hesitation_ms: 0, auto_rating: null, final_rating: null,
    client_created_at: new Date(t).toISOString(), study_group: null, updated_at: updated, ...over,
  });

  it("never downloads raw pen data", async () => {
    await syncNow();
    const q = fake.queries.find((x) => x.table === "attempts")!;
    expect(q.columns).toBe(ATTEMPT_COLUMNS);
    expect(q.columns.split(",")).not.toContain("strokes");
  });

  it("first pull takes the newest rows; later pulls only what changed since (with overlap)", async () => {
    fake.tables.attempts = [row("r1", "2026-10-01T10:00:00.000Z"), row("r2", "2026-10-01T11:00:00.000Z")];
    await syncNow();
    expect(useProgress.getState().log.map((e) => e.id).sort()).toEqual(["r1", "r2"]);
    expect(useProgress.getState().pulledAt?.attempts).toBe("2026-10-01T11:00:00.000Z");

    fake.queries = [];
    await syncNow();
    const q = fake.queries.find((x) => x.table === "attempts")!;
    expect(q.gte).toBe("2026-10-01T10:58:00.000Z"); // cursor − 2 min overlap
  });

  it("a late grade from another device reaches an attempt this device already has", async () => {
    useProgress.setState({ owner: "u1", log: [entry({ id: "r1", mode: "review", synced: true })] });
    fake.tables.attempts = [row("r1", "2026-10-01T12:00:00.000Z", { mode: "review", final_rating: 4 })];
    await syncNow();
    expect(useProgress.getState().log).toHaveLength(1);
    expect(useProgress.getState().log[0].grade).toBe(4);
  });

  it("pages through more than one page of changes", async () => {
    fake.tables.attempts = Array.from({ length: 2500 }, (_, i) =>
      row(`p${i}`, new Date(Date.UTC(2026, 9, 2) + i * 1000).toISOString()));
    const rows = await pullChanged<{ client_id: string; updated_at?: string }>(supabase!, "attempts", ATTEMPT_COLUMNS, "2026-10-01T00:00:00.000Z", 2000);
    expect(new Set(rows.map((r) => r.client_id)).size).toBe(2500);
  });
});

describe("trimLog", () => {
  it("drops the oldest synced entries first and never unsynced ones", () => {
    const log = [entry({ id: "old-unsynced" }), entry({ id: "s1", synced: true }), entry({ id: "s2", synced: true }), entry({ id: "new" })];
    expect(trimLog(log, 2).map((e) => e.id)).toEqual(["old-unsynced", "new"]);
    expect(trimLog(log, 10)).toBe(log);
  });
});
