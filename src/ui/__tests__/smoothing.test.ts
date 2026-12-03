import type { InputStroke } from "../../core/types";
import { SMOOTHING_LEVELS, smoothStroke, smoother } from "../smoothing";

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
