import type { InputStroke } from "../../core/types";
import { SMOOTHING_LEVELS, penAssist, smoothStroke, smoother } from "../smoothing";

/** A horizontal line at 120 Hz with ±2 px vertical jitter and noisy pressure. */
function jittery(speedPxPerS: number, n = 120): InputStroke {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  return Array.from({ length: n }, (_, k) => ({
    x: 20 + (speedPxPerS * k) / 120,
    y: 100 + 2 * rnd(),
    t: 1000 + (k * 1000) / 120,
    p: 0.5 + 0.2 * rnd(),
  }));
}
const rms = (s: InputStroke, key: "y" | "p", centre: number) =>
  Math.sqrt(s.slice(10, -1).reduce((a, q) => a + (q[key]! - centre) ** 2, 0) / (s.length - 11));

describe("pen smoothing (render-only)", () => {
  it("off returns the raw stroke unchanged", () => {
    const s = jittery(200);
    expect(smoothStroke(s, "off")).toBe(s);
  });

  it("never mutates the raw samples used for grading", () => {
    const s = jittery(200);
    const copy = JSON.parse(JSON.stringify(s));
    for (const l of SMOOTHING_LEVELS) smoothStroke(s, l);
    expect(s).toEqual(copy);
  });

  it("starts and ends exactly where the pen touched down and lifted", () => {
    const s = jittery(300);
    for (const l of SMOOTHING_LEVELS) {
      const v = smoothStroke(s, l);
      expect(v).toHaveLength(s.length);
      expect(v[0]).toMatchObject({ x: s[0].x, y: s[0].y });
      expect(v.at(-1)).toMatchObject({ x: s.at(-1)!.x, y: s.at(-1)!.y });
    }
  });

  it("each level removes more jitter than the one below it", () => {
    const s = jittery(100);
    const raw = rms(s, "y", 100);
    const [low, medium, high] = (["low", "medium", "high"] as const).map((l) => rms(smoothStroke(s, l), "y", 100));
    expect(low).toBeLessThan(raw);
    expect(medium).toBeLessThan(low);
    expect(high).toBeLessThan(medium);
    expect(high).toBeLessThan(raw / 2);
  });

  it("smooths pressure as well", () => {
    const s = jittery(100);
    expect(rms(smoothStroke(s, "medium"), "p", 0.5)).toBeLessThan(rms(s, "p", 0.5) * 0.7);
  });

  it("adapts to speed: lag stays small on a fast stroke", () => {
    // A clean fast stroke (1500 px/s): the 1€ filter opens up, so the ink stays close to the pen.
    const s: InputStroke = Array.from({ length: 60 }, (_, k) => ({ x: (1500 * k) / 120, y: 0, t: (k * 1000) / 120 }));
    const f = smoother("medium");
    const lag = s.map(f).map((q, k) => s[k].x - q.x);
    expect(Math.max(...lag)).toBeLessThan(20);
  });

  it("copes with repeated and missing timestamps", () => {
    const s: InputStroke = [
      { x: 0, y: 0, t: 5 },
      { x: 1, y: 1, t: 5 },
      { x: 2, y: 2, t: NaN },
      { x: 3, y: 3, t: 50_000 },
    ];
    for (const q of smoothStroke(s, "high")) expect(Number.isFinite(q.x) && Number.isFinite(q.y)).toBe(true);
  });
});

describe("magnetic guide (render-only)", () => {
  const SIZE = 400;
  /** Guide: a horizontal line at y = 0.5 from x = 0.2 to 0.8 (cell coords). */
  const guide: [number, number][] = Array.from({ length: 32 }, (_, k) => [0.2 + (0.6 * k) / 31, 0.5]);
  /** The learner's line, `off` px below the guide, from x = 0.2 to `to`. */
  const line = (off: number, to = 0.8): InputStroke =>
    Array.from({ length: 60 }, (_, k) => ({ x: SIZE * (0.2 + ((to - 0.2) * k) / 59), y: SIZE * 0.5 + off, t: k * 8 }));
  const meanGap = (s: InputStroke) => s.reduce((a, q) => a + Math.abs(q.y - SIZE * 0.5), 0) / s.length;

  it("pulls nearby ink onto the guide, more at each level", () => {
    const raw = line(12);
    const [low, medium, high] = (["low", "medium", "high"] as const).map((l) => meanGap(smoothStroke(raw, l, guide, SIZE)));
    expect(low).toBeLessThan(12);
    expect(medium).toBeLessThan(low);
    expect(high).toBeLessThan(medium);
    expect(high).toBeLessThan(3);
  });

  it("leaves ink far from the guide alone", () => {
    const raw = line(120); // 0.3 of the cell away: outside every capture radius
    for (const l of ["low", "medium", "high"] as const) expect(meanGap(smoothStroke(raw, l, guide, SIZE))).toBeCloseTo(120, 0);
  });

  it("finishes a stroke along the guide when the pen lifts near its end", () => {
    const v = smoothStroke(line(4, 0.72), "medium", guide, SIZE); // stopped at 87% of the guide
    expect(v.at(-1)).toMatchObject({ x: SIZE * 0.8, y: SIZE * 0.5 });
  });

  it("does not finish a stroke lifted halfway", () => {
    const v = smoothStroke(line(4, 0.5), "high", guide, SIZE);
    expect(v.at(-1)!.x).toBeLessThan(SIZE * 0.55);
  });

  it("none / no guide: no pull", () => {
    const raw = line(12);
    expect(smoothStroke(raw, "off", guide, SIZE)).toBe(raw);
    expect(meanGap(smoothStroke(raw, "high", undefined, SIZE))).toBeCloseTo(12, 0);
  });

  it("never changes the raw samples (grading input)", () => {
    const raw = line(12);
    const copy = JSON.parse(JSON.stringify(raw));
    smoothStroke(raw, "high", guide, SIZE);
    const a = penAssist("high", guide, SIZE);
    raw.forEach((p) => a.push(p));
    expect(raw).toEqual(copy);
  });

  it("follows a hooked guide without jumping to its other arm", () => {
    // ㇄-like guide: down, then right. Ink going down near the vertical arm must not be pulled to the horizontal one.
    const hook: [number, number][] = [
      ...Array.from({ length: 16 }, (_, k) => [0.3, 0.2 + (0.5 * k) / 15] as [number, number]),
      ...Array.from({ length: 16 }, (_, k) => [0.3 + (0.4 * (k + 1)) / 16, 0.7] as [number, number]),
    ];
    const ink: InputStroke = Array.from({ length: 40 }, (_, k) => ({ x: SIZE * 0.3 + 6, y: SIZE * (0.2 + (0.45 * k) / 39), t: k * 8 }));
    const v = smoothStroke(ink, "high", hook, SIZE);
    for (const q of v.slice(0, 30)) expect(Math.abs(q.x - SIZE * 0.3)).toBeLessThan(6);
  });
});
