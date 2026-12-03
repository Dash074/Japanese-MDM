import { useCallback, useEffect, useState } from "react";
import type { KanjiData } from "../core/types";

let cache: Promise<KanjiData> | null = null;

/** Fetch the kanji dataset once. A failed load is not cached, so it can be retried. */
export const loadKanjiData = () =>
  (cache ??= fetch("/data/kanji.json")
    .then((r) => {
      if (!r.ok) throw new Error(`Kanji data: HTTP ${r.status}`);
      return r.json() as Promise<KanjiData>;
    })
    .catch((e: unknown) => {
      cache = null;
      throw e;
    }));

export type KanjiDataState = { data: KanjiData | null; error: Error | null; retry: () => void };

export function useKanjiData(): KanjiDataState {
  const [data, setData] = useState<KanjiData | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    loadKanjiData().then(
      (d) => live && setData(d),
      (e: unknown) => live && setError(e instanceof Error ? e : new Error(String(e))),
    );
    return () => {
      live = false;
    };
  }, [attempt]);
  const retry = useCallback(() => {
    setError(null);
    setAttempt((n) => n + 1);
  }, []);
  return { data, error, retry };
}
