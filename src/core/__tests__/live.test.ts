import { checkLastStroke } from "../live";
import { toAttempt } from "../synth";
import { DATA } from "./load-data";

const SIZE = 300; // toAttempt draws on a 300 px cell

describe("live per-stroke check", () => {
  const entry = DATA.kanji["十"];
  const ref = entry.strokes.map((s) => s.points.map(([x, y]) => [x, y] as [number, number]));

  it("accepts the expected next stroke", () => {
    expect(checkLastStroke(entry, toAttempt("十", ref.slice(0, 1)).strokes, SIZE).ok).toBe(true);
  });

  it("flags a reversed stroke", () => {
    const rev = [[...ref[0]].reverse()];
    expect(checkLastStroke(entry, toAttempt("十", rev).strokes, SIZE).reason).toBe("direction");
  });

  it("flags another stroke of the kanji written out of order", () => {
    expect(checkLastStroke(entry, toAttempt("十", [ref[1]]).strokes, SIZE)).toMatchObject({ ok: false, reason: "order", refStroke: 0, wrote: 1 });
  });

  it("flags 1 → 3 → 2 at the third stroke written (三)", () => {
    const san = DATA.kanji["三"];
    const r = san.strokes.map((s) => s.points.map(([x, y]) => [x, y] as [number, number]));
    expect(checkLastStroke(san, toAttempt("三", [r[0]]).strokes, SIZE).ok).toBe(true);
    expect(checkLastStroke(san, toAttempt("三", [r[0], r[2]]).strokes, SIZE)).toMatchObject({ reason: "order", refStroke: 1, wrote: 2 });
  });

  it("a stroke that matches nothing is a shape problem, not order", () => {
    const squiggle: [number, number][] = Array.from({ length: 20 }, (_, k) => [0.1 + k * 0.04, 0.1 + (k % 2) * 0.6]);
    expect(checkLastStroke(entry, toAttempt("十", [squiggle]).strokes, SIZE).reason).toBe("shape");
  });

  it("flags extra strokes", () => {
    expect(checkLastStroke(entry, toAttempt("十", [...ref, ref[0]]).strokes, SIZE).reason).toBe("extra");
  });
});
