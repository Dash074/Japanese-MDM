import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { analyze } from "../../core/analyze";
import { checkLastStroke, type LiveVerdict } from "../../core/live";
import type { Grade } from "../../core/scheduler";
import type { Analysis, Device, InputStroke, KanjiData } from "../../core/types";
import { GUIDE_LEVELS, progressOf, useProgress, type GuideLevel, type Mode } from "../../lib/progress";
import { saveStrokes } from "../../lib/strokeStore";
import { InkCanvas } from "../../ui/InkCanvas";
import { KanjiGlyph } from "../../ui/KanjiGlyph";
import { Button, Card, Hanko, Pill } from "../../ui/primitives";
import { ERROR_LABEL, LEVEL_LABEL } from "./labels";
import { Replay } from "./Replay";

type Props = {
  data: KanjiData;
  char: string;
  level: GuideLevel;
  mode: Mode;
  /** Small label above the prompt, e.g. "復習 · 3 / 12". */
  eyebrow: string;
  /** A look-alike to show as "not this one" (confusion / proportion drills). */
  contrast?: string;
  /** Computes the automatic FSRS grade (review mode). */
  rate?: (a: Analysis) => Grade;
  /** Extra content in the result panel (e.g. grade buttons). */
  resultExtra?: (a: Analysis) => ReactNode;
  /** Label + handler for the primary button after Check; Enter also triggers it. */
  continueLabel?: string;
  onContinue: (a: Analysis) => void;
  /** Allow "Again" (rewrite the same kanji) after Check. */
  allowRetry?: boolean;
  /** false disables the continue button and Enter (e.g. until a grade is chosen). */
  canContinue?: boolean;
  /** Extra controls below the canvas (e.g. level chips). */
  toolbar?: ReactNode;
  /** Stroke-order demo: plays when a kanji appears (not in Recall, where it would give the answer) and on request. */
  demo?: boolean;
  /** Ask for this many writes of the same kanji before moving on (Skip is always offered). */
  repeat?: number;
};

/** Seconds per stroke in the stroke-order demo. */
const DEMO_STROKE_S = 0.6;

/** Shared writing surface + analysis + feedback for Practice, Review and Drill. */
export function WritingExercise(p: Props) {
  const { data, char, level } = p;
  const entry = data.kanji[char];
  const record = useProgress((s) => s.record);
  const settings = useProgress((s) => s.settings);
  const setSettings = useProgress((s) => s.setSettings);
  /** Study control group: correct/incorrect only, no explanations (implementation.md §7.5). */
  const control = settings.study === "control";

  const [strokes, setStrokes] = useState<InputStroke[]>([]);
  const [device, setDevice] = useState<Device>("mouse");
  const [size, setSize] = useState(0);
  const [result, setResult] = useState<Analysis | null>(null);
  /** The stored guide level before → after recording this attempt (promotion / demotion notice). */
  const [levelChange, setLevelChange] = useState<{ from: GuideLevel; to: GuideLevel } | null>(null);
  const [flash, setFlash] = useState<LiveVerdict | null>(null);
  const [replaying, setReplaying] = useState(false);
  /** Stroke-order demo in the writing cell: a counter (restarts the animation) or null when off. */
  const [demo, setDemo] = useState<number | null>(null);
  /** Writes of this kanji checked so far (for `repeat`). */
  const [round, setRound] = useState(0);
  /** The latest checked attempt (what Skip passes on once the canvas has been cleared). */
  const lastResult = useRef<Analysis | null>(null);

  const reset = useCallback(() => {
    setStrokes([]);
    setResult(null);
    setFlash(null);
    setReplaying(false);
    setLevelChange(null);
  }, []);

  // Start over when the kanji changes. A level change keeps what has been written (the learner
  // may switch guide mid-kanji), and so does a promotion/demotion caused by recording an attempt.
  const prevChar = useRef(char);
  useEffect(() => {
    if (prevChar.current === char) return;
    prevChar.current = char;
    setRound(0);
    reset();
  }, [char, reset]);
  useEffect(() => setFlash(null), [level]);

  // Play the stroke order once when a kanji appears (not in Recall); stop when it has finished.
  const showDemo = !!p.demo && level !== "recall";
  const showDemoRef = useRef(showDemo);
  showDemoRef.current = showDemo;
  useEffect(() => {
    setDemo(showDemoRef.current ? Date.now() : null);
  }, [char]);
  useEffect(() => {
    if (!showDemo) setDemo(null);
  }, [showDemo]);
  const demoMs = (entry.strokes.length + 1) * DEMO_STROKE_S * 1000;
  useEffect(() => {
    if (demo === null) return;
    const t = setTimeout(() => setDemo(null), demoMs);
    return () => clearTimeout(t);
  }, [demo, demoMs]);

  const { rate, mode, onContinue, canContinue } = p;
  const check = useCallback(() => {
    if (!strokes.length || result) return;
    const a = analyze(data, { target: char, strokes, device, size });
    setResult(a);
    lastResult.current = a;
    setDemo(null);
    setRound((r) => r + 1);
    const from = progressOf(useProgress.getState().kanji, char).level;
    const id = record(a, { mode, level, device, strokes: strokes.length, auto: rate?.(a) });
    const to = progressOf(useProgress.getState().kanji, char).level;
    setLevelChange(from !== to ? { from, to } : null);
    void saveStrokes(id, { size, device, strokes });
  }, [strokes, result, data, char, device, size, record, mode, level, rate]);

  const undo = useCallback(() => {
    if (result) return;
    setStrokes((s) => s.slice(0, -1));
    setFlash(null);
  }, [result]);

  const { allowRetry } = p;
  /** More writes of this kanji are still asked for: the primary action is "write again". */
  const more = !!p.repeat && round < p.repeat;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      // Leave keys alone in form fields, and let Enter activate a focused button / link.
      if (el?.closest?.("input, textarea, select, [contenteditable='true']")) return;
      if (e.key === "Enter") {
        if (el?.closest?.("button, a[href], [role='button']")) return;
        e.preventDefault();
        if (!result) check();
        else if (more) reset();
        else if (canContinue !== false) onContinue(result);
      } else if (e.key === "Escape") {
        // After Check, clearing is a retry: only where retries are allowed (not in Review).
        if (!result || allowRetry) reset();
      } else if ((e.ctrlKey || e.metaKey) && e.key === "z") undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [check, reset, undo, result, onContinue, canContinue, allowRetry, more]);

  // Magnetic guide: only where the expected stroke is visible (Trace, Hint), never in Blank/Recall.
  const guide = useMemo(
    () => (level === "trace" || level === "hint" ? entry.strokes.map((s) => s.points as [number, number][]) : undefined),
    [entry, level],
  );

  const onStrokeEnd = (next: InputStroke[]) => {
    if (control || !settings.live || level === "recall" || !size) return;
    const v = checkLastStroke(entry, next, size);
    setFlash(v.ok ? null : v);
  };

  // Which user / reference strokes to highlight in the result.
  const { userBad, refBad } = useMemo(() => {
    const userBad = new Map<number, string>(), refBad: Record<number, string> = {};
    if (control) return { userBad, refBad };
    result?.errors.forEach((e) => {
      const color = e.severity === "major" ? "var(--shu)" : "var(--kincha)";
      if (e.userStroke !== undefined && userBad.get(e.userStroke) !== "var(--shu)") userBad.set(e.userStroke, color);
      if (e.refStroke !== undefined && refBad[e.refStroke] !== "var(--shu)") refBad[e.refStroke] = color;
    });
    return { userBad, refBad };
  }, [result, control]);

  const clean = result && result.errors.length === 0;
  // Recall prompt: a word in context with the target masked (□手 みぎて "right hand"), else a bare reading.
  const cue = entry.examples?.find((e) => e.word.length > 1) ?? entry.examples?.[0];
  const masked = cue ? [...cue.word].map((ch) => (ch === char ? "□" : ch)).join("") : "";
  const reading = entry.kunyomi[0]?.replace(/\..*/, "").replace(/-/g, "") || entry.onyomi[0] || "";
  const contrast = p.contrast ? data.kanji[p.contrast] : undefined;

  return (
    <section className="grid gap-6 md:grid-cols-[minmax(0,440px)_1fr]">
      <div>
        {/* Prompt */}
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <p className="text-xs uppercase tracking-[0.2em] text-ink-muted">{p.eyebrow} · {LEVEL_LABEL[level].en}
              {p.repeat ? ` · ${Math.min(round + (result ? 0 : 1), p.repeat)} / ${p.repeat}` : ""}</p>
            {level === "recall" && !result ? (
              cue ? (
                <p className="flex flex-wrap items-baseline gap-x-3">
                  <span className="font-kanji text-4xl" aria-label={`Write the missing kanji in ${cue.reading}`}>{masked}</span>
                  <span className="font-mincho text-xl font-bold">{cue.reading}</span>
                  <span className="text-ink-muted">“{cue.meaning}”</span>
                </p>
              ) : (
                <p className="font-mincho text-2xl font-bold">
                  {reading} <span className="text-base font-normal text-ink-muted">· “{entry.meanings[0]}”</span>
                </p>
              )
            ) : (
              <p className="flex items-baseline gap-3">
                <span className="font-kanji text-4xl">{char}</span>
                <span className="text-ink-muted">“{entry.meanings[0]}” · {entry.strokes.length} strokes</span>
              </p>
            )}
          </div>
          {contrast ? (
            <div className="flex items-center gap-2 rounded-sm border border-dashed border-shu/50 px-2 py-1" title="Don't confuse with this one">
              <span className="text-xs text-shu">not</span>
              <span className="font-kanji text-2xl text-ink-muted">{contrast.char}</span>
              {contrast.meanings[0] && <span className="text-xs text-ink-muted">“{contrast.meanings[0]}”</span>}
            </div>
          ) : (
            <Link to={`/kanji/${char}`} className="text-sm text-ai hover:underline">details →</Link>
          )}
        </div>

        {/* Writing surface */}
        <div className="relative" onPointerDownCapture={() => setDemo(null)}>
          <InkCanvas
            strokes={strokes}
            onChange={(s, d) => {
              setStrokes(s);
              setDevice(d);
            }}
            onStrokeEnd={onStrokeEnd}
            disabled={!!result}
            onSize={setSize}
            smoothing={settings.smoothing}
            guide={guide}
          >
            {!result && level === "trace" && <KanjiGlyph entry={entry} color="var(--ai)" opacity={0.2} numbers bare />}
            {!result && level === "hint" && strokes.length < entry.strokes.length && (
              <g data-testid="hint-stroke">
                <KanjiGlyph entry={entry} only={strokes.length} color="var(--ai)" opacity={0.3} numbers bare />
              </g>
            )}
            {result && <KanjiGlyph entry={entry} color="var(--ink-muted)" opacity={0.18} bare />}
            {demo !== null && !result && (
              <g data-testid="stroke-order-demo">
                <KanjiGlyph key={demo} entry={entry} color="var(--ink)" opacity={0.75} animate={DEMO_STROKE_S} numbers bare />
              </g>
            )}
          </InkCanvas>
          {result && size > 0 && !replaying && (
            <svg viewBox={`0 0 ${size} ${size}`} className="pointer-events-none absolute inset-0 h-full w-full">
              {strokes.map((s, i) =>
                userBad.has(i) ? (
                  <polyline key={i} points={s.map((q) => `${q.x},${q.y}`).join(" ")} fill="none" stroke={userBad.get(i)}
                    strokeWidth={Math.max(4, size * 0.026)} strokeLinecap="round" strokeLinejoin="round" opacity={0.85} />
                ) : null,
              )}
            </svg>
          )}
          {replaying && (
            <div className="absolute inset-0 rounded-sm bg-surface">
              <Replay strokes={strokes} size={size} onDone={() => setReplaying(false)} />
            </div>
          )}
          {flash && !result && (
            <p role="status" className="absolute inset-x-3 bottom-3 rounded-sm bg-shu/90 px-3 py-1.5 text-center text-sm text-on-shu">
              {flash.reason === "direction" && `Stroke ${flash.refStroke + 1}: other direction`}
              {flash.reason === "shape" && `Stroke ${flash.refStroke + 1} doesn't look right — undo and retry?`}
              {flash.reason === "extra" && `${char} has only ${entry.strokes.length} strokes`}
              {flash.reason === "order" && `Stroke order: that was stroke ${flash.wrote! + 1}. Write stroke ${flash.refStroke + 1} first — undo and retry.`}
            </p>
          )}
        </div>

        {/* Controls */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {!result ? (
            <>
              <Button onClick={undo} disabled={!strokes.length} title="Ctrl+Z">↶ Undo</Button>
              <Button onClick={reset} disabled={!strokes.length} title="Esc">✕ Clear</Button>
              {showDemo && (
                <Button onClick={() => setDemo(demo === null ? Date.now() : null)} aria-pressed={demo !== null}>
                  {demo === null ? "▶ Stroke order" : "■ Stop"}
                </Button>
              )}
              {more && round > 0 && (
                <Button variant="quiet" onClick={() => lastResult.current && onContinue(lastResult.current)}>
                  Skip →
                </Button>
              )}
              <Button variant="primary" className="ml-auto" onClick={check} disabled={!strokes.length} title="Enter">✓ Check</Button>
            </>
          ) : (
            <>
              <Button onClick={() => setReplaying(true)} disabled={replaying}>▶ Replay mine</Button>
              {more ? (
                <>
                  <Button variant="quiet" onClick={() => onContinue(result)} disabled={p.canContinue === false}>Skip → next kanji</Button>
                  <Button variant="primary" className="ml-auto" onClick={reset} title="Enter">
                    ↺ Write it again · {round + 1} / {p.repeat}
                  </Button>
                </>
              ) : (
                <>
                  {p.allowRetry && <Button onClick={reset}>↺ Again</Button>}
                  <Button variant="primary" className="ml-auto" onClick={() => onContinue(result)} title="Enter" disabled={p.canContinue === false}>
                    {p.continueLabel ?? "Next →"}
                  </Button>
                </>
              )}
            </>
          )}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-1.5 text-xs">
          {p.toolbar}
          {!control && (
            <label className="ml-auto flex min-h-8 cursor-pointer items-center gap-1.5 px-1 text-ink-muted">
              <input type="checkbox" checked={settings.live} onChange={(e) => setSettings({ live: e.target.checked })}
                className="h-4 w-4 accent-[var(--shu)]" />
              Live check
            </label>
          )}
        </div>
        <p className="mt-2 text-xs text-ink-muted">{LEVEL_LABEL[level].help} Input: {device}.</p>
      </div>

      {/* Feedback */}
      <div className="space-y-4">
        {!result ? (
          <Card>
            <p className="font-mincho text-lg">一画一画、丁寧に。</p>
            <p className="mt-1 text-sm text-ink-muted">
              Write each stroke carefully, then press <b>Check</b> (or Enter).
              {control
                ? " You'll see whether it was correct, next to the model."
                : " You'll see which stroke went wrong and why: order, direction, count, length, position, or a look-alike kanji."}
            </p>
          </Card>
        ) : (
          <>
            <Card>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs uppercase tracking-[0.2em] text-ink-muted">Result</p>
                  <p className="mt-1 font-mincho text-2xl font-bold">
                    {clean
                      ? "Beautiful — no mistakes."
                      : control
                        ? "Not quite. Compare with the model."
                        : result.bestMatch !== char
                        ? "Look-alike!"
                        : `${result.errors.length} thing${result.errors.length > 1 ? "s" : ""} to fix`}
                  </p>
                  <p className="mt-1 text-sm text-ink-muted">
                    {!control && `Shape match ${Math.round(result.score * 100)}% · `}
                    {(result.timing.totalMs / 1000).toFixed(1)} s
                    {result.timing.hesitationMs > 0 && ` · paused ${(result.timing.hesitationMs / 1000).toFixed(1)} s`}
                  </p>
                </div>
                {clean && <Hanko char={result.score > 0.93 ? "優" : "良"} />}
              </div>
              {!clean && !control && (
                <ul className="mt-4 space-y-2">
                  {result.errors.map((e, i) => (
                    <li key={i} className="flex items-start gap-2 text-sm">
                      <Pill tone={e.severity === "major" ? "shu" : "muted"}>{ERROR_LABEL[e.type]}</Pill>
                      <span className="pt-0.5">{e.message}</span>
                    </li>
                  ))}
                </ul>
              )}
              {levelChange && (
                <p className="mt-4 text-sm" role="status">
                  {GUIDE_LEVELS.indexOf(levelChange.to) > GUIDE_LEVELS.indexOf(levelChange.from) ? (
                    <span className="text-matcha">▲ Guide level up → {LEVEL_LABEL[levelChange.to].jp} {LEVEL_LABEL[levelChange.to].en}. Less help next time.</span>
                  ) : (
                    <span className="text-ink-muted">▼ Guide level → {LEVEL_LABEL[levelChange.to].jp} {LEVEL_LABEL[levelChange.to].en}. More help next time.</span>
                  )}
                </p>
              )}
              {p.resultExtra?.(result)}
            </Card>
            <Card>
              <p className="text-xs uppercase tracking-[0.2em] text-ink-muted">
                Model{Object.keys(refBad).length ? " · strokes to fix highlighted" : ""}
              </p>
              <div className="mt-2 flex items-center gap-6">
                <KanjiGlyph entry={entry} numbers highlight={refBad} className="h-36 w-36 rounded-sm bg-bg" />
                {!control && result.bestMatch !== char && (
                  <div className="text-center">
                    <KanjiGlyph entry={data.kanji[result.bestMatch]} color="var(--ink-muted)" className="h-24 w-24 rounded-sm bg-bg" />
                    <p className="mt-1 text-xs text-ink-muted">you wrote {result.bestMatch}</p>
                  </div>
                )}
              </div>
            </Card>
          </>
        )}
      </div>
    </section>
  );
}
