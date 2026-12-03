import { existsSync, readFileSync } from "node:fs";

/**
 * Reads .env (no dotenv dependency). A missing file yields {} so that merely importing this
 * module (e.g. the skipped live E2E spec in CI) doesn't crash; `sql()` reports what is missing.
 */
export const env: Record<string, string> = !existsSync(".env") ? {} : Object.fromEntries(
  readFileSync(".env", "utf8")
    .split(/\r?\n/)
    .filter((l) => /^\w+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);

/** Run SQL via the Supabase Management API (admin). Throws on error. */
export async function sql<T = Record<string, unknown>>(query: string): Promise<T[]> {
  const { SUPABASE_ACCESS_TOKEN: token, SUPABASE_PROJECT_REF: ref } = env;
  if (!token || !ref) throw new Error("SUPABASE_ACCESS_TOKEN / SUPABASE_PROJECT_REF missing from .env");
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`SQL failed (${res.status}): ${text}`);
  return JSON.parse(text);
}
