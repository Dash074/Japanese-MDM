import { expect, test } from "@playwright/test";
import { fresh, strokesOf, draw, writeKanji } from "./helpers";

test.beforeEach(async ({ page }) => fresh(page));

const demo = (page: import("@playwright/test").Page) => page.getByTestId("stroke-order-demo");

test("practice plays the stroke order when a kanji appears; writing stops it; the button replays it", async ({ page }) => {
  await page.goto("/practice/山");
  await expect(demo(page)).toBeAttached();
  // Pen down on the cell stops the demo so it doesn't draw over the learner's ink.
  const box = (await page.getByLabel("Writing area").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(demo(page)).toHaveCount(0);
  await page.mouse.up();
  await page.getByRole("button", { name: "▶ Stroke order" }).click();
  await expect(demo(page)).toBeAttached();
  await page.getByRole("button", { name: "■ Stop" }).click();
  await expect(demo(page)).toHaveCount(0);
});

test("the demo ends by itself after the last stroke", async ({ page }) => {
  await page.goto("/practice/一"); // 1 stroke → ~1.2 s
  await expect(demo(page)).toBeAttached();
  await expect(demo(page)).toHaveCount(0, { timeout: 3000 });
  await expect(page.getByRole("button", { name: "▶ Stroke order" })).toBeVisible();
});

test("recall level never shows the stroke order (it would give the answer away)", async ({ page }) => {
  await page.goto("/practice/山");
  await page.getByRole("button", { name: /Recall/ }).click();
  await expect(demo(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "▶ Stroke order" })).toHaveCount(0);
});

test("practice asks for 5 writes of a kanji, then offers Next", async ({ page }) => {
  test.slow();
  await page.goto("/practice/一");
  await expect(page.getByText(/· 1 \/ 5/)).toBeVisible();
  for (let k = 1; k <= 5; k++) {
    await writeKanji(page, "一");
    await page.getByRole("button", { name: /Check/ }).click();
    await expect(page.getByText(/Beautiful|to fix/)).toBeVisible();
    if (k < 5) {
      await expect(page.getByRole("button", { name: "Skip → next kanji" })).toBeVisible();
      await page.getByRole("button", { name: `↺ Write it again · ${k + 1} / 5` }).click();
      await expect(page.getByText(new RegExp(`· ${k + 1} / 5`))).toBeVisible();
      await expect(page).toHaveURL(/\/practice\/%E4%B8%80$/);
    }
  }
  await expect(page.getByRole("button", { name: /Next/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "↺ Again" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Write it again/ })).toHaveCount(0);
  // Every write was recorded.
  const attempts = await page.evaluate(() => JSON.parse(localStorage.getItem("fude-progress-v1")!).state.log.length);
  expect(attempts).toBe(5);
});

test("Enter after Check writes again while rounds remain", async ({ page }) => {
  await page.goto("/practice/一");
  await writeKanji(page, "一");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: /Write it again · 2 \/ 5/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: /Check/ })).toBeVisible();
  await expect(page).toHaveURL(/\/practice\/%E4%B8%80$/);
});

test("Skip moves on to another kanji, after Check or before the next write", async ({ page }) => {
  await page.goto("/practice/一");
  await writeKanji(page, "一");
  await page.getByRole("button", { name: /Check/ }).click();
  await page.getByRole("button", { name: "Skip → next kanji" }).click();
  await expect(page).not.toHaveURL(/\/practice\/%E4%B8%80$/);
  // Round counter starts again on the new kanji.
  await expect(page.getByText(/· 1 \/ 5/)).toBeVisible();

  await page.goto("/practice/二");
  await writeKanji(page, "二");
  await page.getByRole("button", { name: /Check/ }).click();
  await page.getByRole("button", { name: /Write it again/ }).click();
  await page.getByRole("button", { name: "Skip →" }).click();
  await expect(page).not.toHaveURL(/\/practice\/%E4%BA%8C$/);
});

test("review is unchanged: no demo, no repeats", async ({ page }) => {
  await page.goto("/review");
  await page.getByRole("button", { name: /Start writing/ }).click();
  await expect(demo(page)).toHaveCount(0);
  const char = await page.locator(".font-kanji.text-4xl").first().innerText();
  await writeKanji(page, char);
  await page.getByRole("button", { name: /Check/ }).click();
  await expect(page.getByRole("button", { name: /Write it again/ })).toHaveCount(0);
});

test("pen assist: setting persists and grading is unaffected", async ({ page }) => {
  test.slow();
  await page.goto("/settings");
  const select = page.getByLabel("Pen assist");
  await expect(select).toHaveValue("medium");
  await select.selectOption("high");
  await page.reload();
  await expect(page.getByLabel("Pen assist")).toHaveValue("high");
  // The try-it pad draws.
  const pad = page.getByLabel("Writing area");
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 120, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "✕ Clear" })).toBeEnabled();

  // Heavy smoothing still grades the raw strokes: a correct 右 stays correct.
  await page.goto("/practice/右");
  await writeKanji(page, "右");
  await page.getByRole("button", { name: /Check/ }).click();
  await expect(page.getByText("Beautiful — no mistakes.")).toBeVisible();
  // ...and a stroke-order error is still caught.
  await page.getByRole("button", { name: /Write it again/ }).click();
  const s = strokesOf("右");
  await draw(page, [s[1], s[0], ...s.slice(2)]);
  await page.getByRole("button", { name: /Check/ }).click();
  await expect(page.getByText("書き順 Stroke order").first()).toBeVisible();
});

async function setAssist(page: import("@playwright/test").Page, level: "off" | "low" | "medium" | "high") {
  await page.goto("/settings");
  await page.getByLabel("Pen assist").selectOption(level);
}

/** Ink alpha on the writing canvas at a point in 0–1 cell coords. */
async function inkAt(page: import("@playwright/test").Page, x: number, y: number) {
  return page.getByLabel("Writing area").evaluate((c: HTMLCanvasElement, [x, y]) => {
    const dpr = c.width / c.clientWidth;
    return c.getContext("2d")!.getImageData(Math.round(x * c.width), Math.round(y * c.width), 1, 1).data[3] * (dpr > 0 ? 1 : 0);
  }, [x, y]);
}

for (const [level, onGuide] of [["high", true], ["off", false]] as const) {
  test(`pen assist ${level}: ink drawn just below the trace ${onGuide ? "snaps onto it" : "stays where it was drawn"}`, async ({ page }) => {
    await setAssist(page, level);
    await page.goto("/practice/一");
    const ref = strokesOf("一")[0];
    const OFF = 0.03;
    await draw(page, [ref.map(([x, y]) => [x, y + OFF] as [number, number])]);
    const [mx, my] = ref[Math.floor(ref.length / 2)];
    const atGuide = await inkAt(page, mx, my);
    const atPen = await inkAt(page, mx, my + OFF);
    if (onGuide) {
      expect(atGuide).toBeGreaterThan(0);
      expect(atPen).toBe(0);
    } else {
      expect(atGuide).toBe(0);
      expect(atPen).toBeGreaterThan(0);
    }
  });
}

test("pen assist never changes the grade: same writing, same score at None and High", async ({ page }) => {
  test.slow();
  const shaky = strokesOf("右").map((s) => s.map(([x, y], k) => [x + 0.015, y + (k % 2 ? 0.012 : -0.004)] as [number, number]));
  const scores: string[] = [];
  for (const level of ["off", "high"] as const) {
    await setAssist(page, level);
    await page.goto("/practice/右");
    await draw(page, shaky);
    await page.getByRole("button", { name: /Check/ }).click();
    scores.push(await page.getByText(/Shape match \d+%/).innerText());
  }
  expect(scores[1].match(/Shape match \d+%/)![0]).toBe(scores[0].match(/Shape match \d+%/)![0]);
});

test("hint shows the next stroke after each stroke written", async ({ page }) => {
  await page.goto("/practice/三");
  await page.getByRole("button", { name: /Hint/ }).click();
  const hint = page.getByTestId("hint-stroke");
  await expect(hint.locator("text")).toHaveText("1");
  const s = strokesOf("三");
  await draw(page, [s[0]]);
  await expect(hint.locator("text")).toHaveText("2");
  await draw(page, [s[1]]);
  await expect(hint.locator("text")).toHaveText("3");
  await draw(page, [s[2]]);
  await expect(hint).toHaveCount(0);
});

test("changing the guide level keeps what has been written", async ({ page }) => {
  await page.goto("/practice/三");
  await draw(page, [strokesOf("三")[0]]);
  for (const l of [/Blank/, /Recall/, /Hint/, /Trace/]) {
    await page.getByRole("button", { name: l }).click();
    await expect(page.getByRole("button", { name: /Undo/ })).toBeEnabled();
  }
  await draw(page, strokesOf("三").slice(1));
  await page.getByRole("button", { name: /Check/ }).click();
  await expect(page.getByText("Beautiful — no mistakes.")).toBeVisible();
});

test("live check stops a stroke written out of order (1 → 3 → 2)", async ({ page }) => {
  await page.goto("/practice/三");
  const s = strokesOf("三");
  await draw(page, [s[0], s[2]]);
  await expect(page.getByRole("status")).toContainText("Stroke order: that was stroke 3. Write stroke 2 first");
  // Finishing in the wrong order anyway is a major stroke-order error on Check.
  await draw(page, [s[1]]);
  await page.getByRole("button", { name: /Check/ }).click();
  await expect(page.getByText("書き順 Stroke order").first()).toBeVisible();
});
