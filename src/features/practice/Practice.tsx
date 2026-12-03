import { useEffect, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import type { KanjiData } from "../../core/types";
import { GUIDE_LEVELS, pickNext, progressOf, useProgress, type GuideLevel } from "../../lib/progress";
import { LEVEL_LABEL } from "./labels";
import { WritingExercise } from "./WritingExercise";

/** Writes of each kanji asked for before moving on (Skip is always offered). */
const REPEAT = 5;

/** Free practice on any kanji, at the learner's guide level or one they choose. */
export function Practice({ data }: { data: KanjiData }) {
  const params = useParams();
  const navigate = useNavigate();
  const progress = useProgress((s) => s.kanji);
  const valid = !!params.char && !!data.kanji[params.char]?.taught;
  const char = valid ? params.char! : pickNext(data, progress);
  const [levelOverride, setLevelOverride] = useState<GuideLevel | null>(null);
  const level = levelOverride ?? progressOf(progress, char).level;

  useEffect(() => setLevelOverride(null), [char]);

  // Pin the pick in the URL: recomputing it on every progress change would switch kanji
  // (and wipe the result) as soon as the attempt is recorded.
  if (!valid) return <Navigate replace to={`/practice/${char}`} />;

  return (
    <WritingExercise
      data={data}
      char={char}
      level={level}
      mode="practice"
      eyebrow="練習 Practice"
      allowRetry
      demo
      repeat={REPEAT}
      onContinue={() => navigate(`/practice/${pickNext(data, useProgress.getState().kanji, char)}`)}
      toolbar={GUIDE_LEVELS.map((l) => (
        <button
          key={l}
          onClick={() => setLevelOverride(l)}
          className={`rounded-full border px-2.5 py-1 ${l === level ? "border-ai bg-ai/10 text-ai" : "border-grid text-ink-muted hover:text-ink"}`}
        >
          {LEVEL_LABEL[l].jp} {LEVEL_LABEL[l].en}
        </button>
      ))}
    />
  );
}
