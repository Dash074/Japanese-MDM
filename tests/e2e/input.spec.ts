import { expect, test, type Page } from "@playwright/test";
import { draw, fresh, strokesOf, writeKanji } from "./helpers";

/**
 * Pen / touch input robustness on the writing canvas (audit 2026-12), plus regression checks
 * for screens that used to crash or lose state.
 */
test.beforeEach(async ({ page }) => fresh(page));

type Ev = { type: string; id: number; pointer: "pen" | "touch" | "mouse"; x: number; y: number };

/** Dispatch synthetic pointer events (x, y in 0–1 cell coords) with explicit pointer ids. */
async function pointers(page: Page, events: Ev[]) {
  await page.evaluate(async (evs) => {
    const c = document.querySelector("canvas[aria-label='Writing area']")!;
    const r = c.getBoundingClientRect();
    for (const e of evs) {
      c.dispatchEvent(new PointerEvent(e.type, {
        bubbles: true, cancelable: true, pointerId: e.id, pointerType: e.pointer, isPrimary: e.id === 1,
        clientX: r.left + e.x * r.width, clientY: r.top + e.y * r.height,
        pressure: e.pointer === "pen" ? 0.5 : 0, button: 0, buttons: e.type === "pointerup" ? 0 : 1,
      }));
      await new Promise((res) => setTimeout(res, 8));
    }
  }, events);
}

/** A pen stroke along 一 (y = 0.5, x 0.15 → 0.85) as pointer events. */
const penLine = (from: number, to: number, id = 1): Ev[] =>
  Array.from({ length: 8 }, (_, k) => ({ type: "pointermove", id, pointer: "pen" as const, x: from + ((to - from) * (k + 1)) / 8, y: 0.5 }));

const strokeCount = (page: Page) => page.getByText(/Shape match/).innerText();

test("a resting palm can't splice into or cut short a pen stroke", async ({ page }) => {
  await page.goto("/practice/一");
  await page.getByLabel("Writing area").waitFor();
  await pointers(page, [
    { type: "pointerdown", id: 1, pointer: "pen", x: 0.15, y: 0.5 },
    ...penLine(0.15, 0.5),
    // palm (touch, another pointer) moves and lifts mid-stroke
    { type: "pointermove", id: 2, pointer: "touch", x: 0.9, y: 0.9 },
    { type: "pointermove", id: 2, pointer: "touch", x: 0.92, y: 0.95 },
    { type: "pointerup", id: 2, pointer: "touch", x: 0.92, y: 0.95 },
    ...penLine(0.5, 0.85),
    { type: "pointerup", id: 1, pointer: "pen", x: 0.85, y: 0.5 },
  ]);
  await page.getByRole("button", { name: /Check/ }).click();
  await expect(page.getByText("Beautiful — no mistakes.")).toBeVisible();
  // One clean stroke, no detour to the palm: near-perfect shape.
  const pct = Number((await strokeCount(page)).match(/(\d+)%/)![1]);
  expect(pct).toBeGreaterThanOrEqual(90);
});

test("a pen takes over from a palm that touched first", async ({ page }) => {
  await page.goto("/practice/一");
  await page.getByLabel("Writing area").waitFor();
  await pointers(page, [
    { type: "pointerdown", id: 2, pointer: "touch", x: 0.9, y: 0.9 }, // palm lands first
    { type: "pointermove", id: 2, pointer: "touch", x: 0.92, y: 0.92 },
    { type: "pointerdown", id: 1, pointer: "pen", x: 0.15, y: 0.5 },
    ...penLine(0.15, 0.85),
    { type: "pointerup", id: 1, pointer: "pen", x: 0.85, y: 0.5 },
    { type: "pointerup", id: 2, pointer: "touch", x: 0.92, y: 0.92 },
  ]);
  await page.getByRole("button", { name: /Check/ }).click();
  await expect(page.getByText("Beautiful — no mistakes.")).toBeVisible();
  expect(await page.getByText("Input: pen.").count()).toBe(1);
});

test("a cancelled touch is discarded", async ({ page }) => {
  await page.goto("/practice/一");
  await page.getByLabel("Writing area").waitFor();
  await pointers(page, [
    { type: "pointerdown", id: 3, pointer: "touch", x: 0.2, y: 0.2 },
    { type: "pointermove", id: 3, pointer: "touch", x: 0.6, y: 0.6 },
    { type: "pointercancel", id: 3, pointer: "touch", x: 0.6, y: 0.6 },
  ]);
  await expect(page.getByRole("button", { name: /Undo/ })).toBeDisabled();
});

test("strokes stay aligned with the cell when it is resized", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.goto("/practice/二");
  await writeKanji(page, "二"); // drawn at desktop size …
  await page.setViewportSize({ width: 390, height: 844 }); // … then the cell shrinks (rotation)
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: /Check/ }).click();
  await expect(page.getByText("Beautiful — no mistakes.")).toBeVisible();
  // Live check / analysis use the new size: strokes must still sit on the guide.
  const box = (await page.getByLabel("Writing area").boundingBox())!;
  const ink = await page.evaluate(([w]) => {
    const c = document.querySelector("canvas[aria-label='Writing area']") as HTMLCanvasElement;
    const ctx = c.getContext("2d")!;
    const k = c.width / w;
    let maxX = 0, maxY = 0;
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4)
      if (d[i] > 0) {
        maxX = Math.max(maxX, ((i - 3) / 4) % c.width);
        maxY = Math.max(maxY, Math.floor((i - 3) / 4 / c.width));
      }
    return { x: maxX / k / w, y: maxY / k / w };
  }, [box.width]);
  // 二's lower stroke ends ≈ (0.85, 0.75) of the cell; unscaled strokes would run off the edge.
  expect(ink.x).toBeLessThan(0.95);
  expect(ink.x).toBeGreaterThan(0.7);
  expect(ink.y).toBeLessThan(0.9);
});

test("ink follows the theme", async ({ page }) => {
  await page.goto("/practice/一");
  await writeKanji(page, "一");
  const pixel = () => page.evaluate(() => {
    const c = document.querySelector("canvas[aria-label='Writing area']") as HTMLCanvasElement;
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] === 255) return d[i - 3] + d[i - 2] + d[i - 1];
    return -1;
  });
  const before = await pixel();
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark"));
  await expect.poll(pixel).not.toBe(before);
});

test("review: Esc after Check does not allow a retry", async ({ page }) => {
  test.slow();
  await page.goto("/review");
  await page.getByRole("button", { name: /Start writing/ }).click();
  const char = await page.locator(".font-kanji.text-4xl").first().innerText();
  await writeKanji(page, char);
  await page.getByRole("button", { name: /Check/ }).click();
  await expect(page.getByText(/Auto-graded/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText(/Auto-graded/)).toBeVisible();
});

test("Enter on a focused level button selects it instead of checking", async ({ page }) => {
  await page.goto("/practice/山");
  await page.getByLabel("Writing area").waitFor();
  const s = strokesOf("山");
  await draw(page, s.slice(0, 1));
  await page.getByRole("button", { name: /Recall/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Practice · Recall/i)).toBeVisible();
  await expect(page.getByText("Result")).toHaveCount(0);
});

test("malformed drill links don't crash the app", async ({ page }) => {
  for (const r of ["1", '{"kind":"direction"}', '{"kind":"x"}']) {
    await page.goto(`/drill?r=${encodeURIComponent(r)}`);
    await expect(page.getByText("No drill selected.")).toBeVisible();
    await expect(page.getByRole("navigation")).toBeVisible();
  }
});

test("/practice pins its kanji so the result stays after Check", async ({ page }) => {
  await page.goto("/practice");
  await expect(page).toHaveURL(/\/practice\/.+/);
  const char = decodeURIComponent(page.url().split("/practice/")[1]);
  await writeKanji(page, char);
  await page.getByRole("button", { name: /Check/ }).click();
  await page.waitForTimeout(300);
  await expect(page.getByText("Result")).toBeVisible();
});

test("kanji data that fails to load can be retried", async ({ page }) => {
  let block = true;
  await page.route("**/data/kanji.json", (r) => (block ? r.abort() : r.continue()));
  await page.goto("/");
  await expect(page.getByText(/Couldn't load the kanji data/)).toBeVisible();
  block = false;
  await page.getByRole("button", { name: /Retry/ }).click();
  await expect(page.getByText("Couldn't load the kanji data")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("loading");
});

test("settings are reachable from the header", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);
});
