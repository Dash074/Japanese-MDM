import { analyze } from "../analyze";
import { detectEnding } from "../classifier";
import { checkLastStroke } from "../live";
import { hungarian } from "../matcher/hungarian";
import { parseRecommendation } from "../recommender";
import { autoRate, formatInterval } from "../scheduler";
import { refOf, toAttempt } from "../synth";
import type { InputStroke } from "../types";
import { rescaleStrokes } from "../../ui/InkCanvas";
import { DATA } from "./load-data";

/** Regression tests for corrupt / hostile input found in the 2026-12 audit. */
describe("analysis survives corrupt input", () => {
  it("hungarian terminates on non-finite costs", () => {
    expect(hungarian([[NaN]])).toEqual([0]);
    expect(hungarian([[Infinity, 1], [1, NaN]])).toEqual([1, 0]);
  });

  it("an Infinity coordinate is dropped instead of hanging the matcher", () => {
    const at = toAttempt("一", refOf(DATA, "一"));
    at.strokes[0].splice(3, 0, { x: Infinity, y: 10, t: at.strokes[0][2].t + 1 });
    const a = analyze(DATA, at);
    expect(a.errors).toEqual([]);
    expect(Number.isFinite(a.score)).toBe(true);
  });

  it("NaN coordinates and times are dropped", () => {
    const at = toAttempt("二", refOf(DATA, "二"));
    at.strokes[1].push({ x: NaN, y: NaN, t: NaN });
    const a = analyze(DATA, at);
    expect(a.errors).toEqual([]);
    expect(Number.isFinite(a.timing.totalMs)).toBe(true);
  });

  it("timestamps that run backwards never give negative durations", () => {
    const at = toAttempt("二", refOf(DATA, "二"));
    const [s1, s2] = at.strokes;
    at.strokes = [s1.map((p) => ({ ...p, t: p.t + 10_000 })), s2];
    const a = analyze(DATA, at);
    expect(a.timing.totalMs).toBeGreaterThanOrEqual(0);
    expect(a.timing.meanStrokeMs).toBeGreaterThanOrEqual(0);
  });

  it("a zero duration is not graded Easy for speed", () => {
    const a = analyze(DATA, toAttempt("一", refOf(DATA, "一")));
    const g = autoRate({ ...a, timing: { totalMs: 0, hesitationMs: 0, meanStrokeMs: 0 } }, 1, { msPerStroke: 500, hesitationMs: 0 });
    expect(g).toBe(3);
  });

  it("unknown target kanji fails with a clear error", () => {
    expect(() => analyze(DATA, { target: "龘", strokes: [], device: "mouse", size: 300 })).toThrow(/unknown kanji/);
  });

  it("ending detection handles very long pen strokes (no spread overflow)", () => {
    const s: InputStroke = Array.from({ length: 200_000 }, (_, k) => ({ x: k / 1000, y: 0, t: k, p: 0.5 }));
    expect(() => detectEnding(s)).not.toThrow();
  });

  it("live check with no strokes is a no-op", () => {
    expect(checkLastStroke(DATA.kanji["十"], [], 300).ok).toBe(true);
  });

  it("formatInterval never prints NaN", () => {
    expect(formatInterval(NaN)).toBe("—");
  });
});

describe("parseRecommendation (drill links)", () => {
  it.each([null, 1, "x", [], {}, { kind: "x" }, { kind: "direction" }, { kind: "direction", kanji: "山" },
    { kind: "order", kanji: "山" }, { kind: "confusion", target: "右", wrote: "左", count: "2" }])("rejects %j", (v) => {
    expect(parseRecommendation(v)).toBeNull();
  });

  it("accepts every well-formed kind", () => {
    expect(parseRecommendation({ kind: "confusion", target: "右", wrote: "左", count: 2 })).toMatchObject({ kind: "confusion" });
    expect(parseRecommendation({ kind: "order", kanji: "右", rate: 0.5 })).toMatchObject({ kind: "order" });
    expect(parseRecommendation({ kind: "direction", kanji: ["十"] })).toMatchObject({ kind: "direction" });
    expect(parseRecommendation({ kind: "ending", kanji: ["木"] })).toMatchObject({ kind: "ending" });
    expect(parseRecommendation({ kind: "proportion", kanji: "土", lookalike: "士" })).toEqual({ kind: "proportion", kanji: "土", lookalike: "士" });
    expect(parseRecommendation({ kind: "clear-reviews", due: 3 })).toEqual({ kind: "clear-reviews", due: 3 });
  });

  it("drops unknown extra fields", () => {
    expect(parseRecommendation({ kind: "clear-reviews", due: 3, __proto__x: 1 })).toEqual({ kind: "clear-reviews", due: 3 });
  });
});

describe("rescaleStrokes (canvas resize)", () => {
  it("scales coordinates, keeps time and pressure", () => {
    const s: InputStroke[] = [[{ x: 100, y: 50, t: 1, p: 0.4 }]];
    expect(rescaleStrokes(s, 400, 200)).toEqual([[{ x: 50, y: 25, t: 1, p: 0.4 }]]);
  });
  it("is a no-op for an unknown or unchanged size", () => {
    const s: InputStroke[] = [[{ x: 1, y: 2, t: 3 }]];
    expect(rescaleStrokes(s, 0, 300)).toBe(s);
    expect(rescaleStrokes(s, 300, 300)).toBe(s);
  });
});

describe("dataset", () => {
  it("every meaning and reading is a string", () => {
    for (const k of Object.values(DATA.kanji))
      for (const v of [...k.meanings, ...k.onyomi, ...k.kunyomi]) expect(typeof v, `${k.char}: ${String(v)}`).toBe("string");
  });
});
