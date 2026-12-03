import { analyze } from "../analyze";
import { autoRate } from "../scheduler";
import { refOf, toAttempt } from "../synth";
import { nextLevel } from "../../lib/progress";
import { DATA } from "./load-data";

/** Stroke order is enforced: any out-of-order stroke is a major error with consequences. */
describe("stroke order is enforced", () => {
  const write = (char: string, order: number[]) => {
    const ref = refOf(DATA, char);
    return analyze(DATA, toAttempt(char, order.map((k) => ref[k])));
  };

  it.each([
    ["三", [0, 2, 1]],
    ["川", [1, 0, 2]],
    ["右", [1, 0, 2, 3, 4]],
  ] as const)("%s written %j → major order error", (char, order) => {
    const a = write(char, [...order]);
    const order_ = a.errors.filter((e) => e.type === "order");
    expect(order_.length).toBeGreaterThan(0);
    expect(order_.every((e) => e.severity === "major")).toBe(true);
  });

  it("an adjacent swap blocks guide-level promotion and is graded Hard at best", () => {
    const a = write("三", [0, 2, 1]);
    const p = { level: "trace" as const, streak: 5, fails: 0, attempts: 5, clean: 5, best: 1, errors: {}, lastSeen: 0 };
    expect(nextLevel(p, a).level).toBe("trace");
    expect(autoRate(a, 3)).toBeLessThanOrEqual(2);
  });

  it("the right order is still clean", () => {
    expect(write("三", [0, 1, 2]).errors).toEqual([]);
  });
});
