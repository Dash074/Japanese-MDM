import { expect, test } from "@playwright/test";
import { writeKanji } from "./helpers";

/** NFR-04: after one online visit, the installed app works fully offline. */
test("practice works offline after the first visit", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // Second online load goes through the now-active service worker and fills its cache.
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await page.goto("/practice/山");
  await expect(page.getByLabel("Writing area")).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByLabel("Writing area")).toBeVisible();
  await writeKanji(page, "山");
  await page.getByRole("button", { name: /Check/ }).click();
  await expect(page.getByText("Beautiful — no mistakes.")).toBeVisible();

  // A different route, never visited, also loads offline (SPA shell fallback).
  await page.goto("/library");
  await expect(page.getByRole("link", { name: "右" })).toBeVisible();
});

test("manifest is valid for installation", async ({ request }) => {
  const m = await (await request.get("/manifest.webmanifest")).json();
  expect(m.display).toBe("standalone");
  expect(m.icons.some((i: { sizes: string }) => i.sizes === "512x512")).toBe(true);
  expect((await request.get("/icon-512.png")).ok()).toBe(true);
});

test("install precaches the build's hashed JS/CSS and the theme bootstrap", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const cached = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) urls.push(new URL(r.url).pathname);
    return urls;
  });
  const used = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>("script[src^='/assets/'], link[href^='/assets/']")).map(
      (el) => new URL("src" in el && el.src ? el.src : (el as HTMLLinkElement).href).pathname,
    ),
  );
  expect(used.length).toBeGreaterThan(0);
  for (const a of used) expect(cached).toContain(a);
  expect(cached).toContain("/theme-init.js");
});

test("theme-init.js applies the saved theme during page parse (allowed by the CSP)", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("fude-theme", "dark"));
  await page.goto("/", { waitUntil: "commit" });
  await page.waitForSelector("head script[src='/theme-init.js']", { state: "attached" });
  // theme-init.js is a blocking script in <head>: by DOMContentLoaded the attribute is set.
  await page.waitForLoadState("domcontentloaded");
  expect(await page.evaluate(() => document.documentElement.getAttribute("data-theme"))).toBe("dark");
});
