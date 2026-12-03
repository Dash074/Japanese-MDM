import { useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import type { InputStroke } from "../../core/types";
import { useProgress, type Settings as SettingsT } from "../../lib/progress";
import { InkCanvas } from "../../ui/InkCanvas";
import { clearStrokes, loadAllStrokes } from "../../lib/strokeStore";
import { Button, Card, Heading } from "../../ui/primitives";
import { SMOOTHING_LEVELS, type Smoothing } from "../../ui/smoothing";
import { Account } from "../auth/Account";

/** 設定 — settings, pen test and data export (FR-14, FR-15). */
export function Settings() {
  const { settings, setSettings, log, cards, kanji, reset } = useProgress(
    useShallow((s) => ({ settings: s.settings, setSettings: s.setSettings, log: s.log, cards: s.cards, kanji: s.kanji, reset: s.reset })),
  );
  const [confirming, setConfirming] = useState(false);

  const download = (name: string, body: string, type: string) => {
    const url = URL.createObjectURL(new Blob([body], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    // Revoking synchronously can cancel the download in some browsers.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  const stamp = new Date().toISOString().slice(0, 10);
  // Raw strokes (from IndexedDB) are attached per attempt so exports can become test fixtures.
  const exportJson = async () => {
    const raw = await loadAllStrokes();
    const withRaw = log.map((e) => (raw[e.id] ? { ...e, raw: raw[e.id] } : e));
    const body = { version: 1, exportedAt: new Date().toISOString(), kanji, cards, log: withRaw };
    download(`fude-export-${stamp}.json`, JSON.stringify(body), "application/json");
  };
  const exportCsv = () => {
    const cols = ["at", "kanji", "mode", "level", "device", "bestMatch", "score", "strokes", "ms", "hesitationMs", "errors", "auto", "grade"] as const;
    const rows = log.map((e) =>
      cols.map((c) => (c === "at" ? new Date(e.at).toISOString() : c === "errors" ? e.errors.join("|") : String(e[c] ?? ""))).join(","),
    );
    download(`fude-attempts-${stamp}.csv`, [cols.join(","), ...rows].join("\n"), "text/csv");
  };

  return (
    <section className="max-w-2xl space-y-5">
      <Heading jp="設定" en="Settings" />

      <Account />

      <Card className="space-y-4">
        <label className="flex items-center justify-between gap-4">
          <span>
            <span className="block font-bold">新しい漢字 · New kanji per day</span>
            <span className="text-sm text-ink-muted">How many new kanji review sessions introduce each day.</span>
          </span>
          <select
            value={settings.dailyNew}
            onChange={(e) => setSettings({ dailyNew: Number(e.target.value) })}
            className="rounded-sm border border-grid bg-bg px-2 py-1"
          >
            {[0, 3, 5, 8, 10, 15].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label className="flex items-center justify-between gap-4">
          <span>
            <span className="block font-bold">即時チェック · Live stroke check</span>
            <span className="text-sm text-ink-muted">Flag a wrong stroke as soon as you lift the pen (not in Recall mode).</span>
          </span>
          <input type="checkbox" checked={settings.live} onChange={(e) => setSettings({ live: e.target.checked })}
            className="h-5 w-5 accent-[var(--shu)]" />
        </label>
      </Card>

      <PenTest />

      <PenSmoothing settings={settings} setSettings={setSettings} />

      <Card className="space-y-2">
        <label className="flex items-center justify-between gap-4">
          <span>
            <span className="block font-bold">研究 · Study group</span>
            <span className="text-sm text-ink-muted">
              For the learning study. <b>Full</b>: error-aware feedback and recommendations. <b>Control</b>: correct / incorrect only,
              self-graded reviews. Enrol participants with a link ending in <code>?study=control</code> or <code>?study=full</code>.
            </span>
          </span>
          <select
            value={settings.study}
            onChange={(e) => setSettings({ study: e.target.value as "full" | "control" })}
            className="rounded-sm border border-grid bg-bg px-2 py-1"
            aria-label="Study group"
          >
            <option value="full">Full</option>
            <option value="control">Control</option>
          </select>
        </label>
      </Card>

      <Card className="space-y-3">
        <h2 className="font-bold">データ · Your data</h2>
        <p className="text-sm text-ink-muted">
          {log.length} attempts and {Object.keys(cards).length} review cards are stored in this browser. Export them for research or backup.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void exportJson()} disabled={!log.length}>⬇ Export JSON</Button>
          <Button onClick={exportCsv} disabled={!log.length}>⬇ Export CSV</Button>
          {!confirming ? (
            <Button variant="quiet" className="ml-auto text-shu" onClick={() => setConfirming(true)}>Reset all progress…</Button>
          ) : (
            <span className="ml-auto flex items-center gap-2 text-sm">
              Delete everything?
              <Button variant="primary" onClick={() => { reset(); void clearStrokes(); setConfirming(false); }}>Yes, reset</Button>
              <Button onClick={() => setConfirming(false)}>Cancel</Button>
            </span>
          )}
        </div>
      </Card>
    </section>
  );
}

/** Live readout of pointer type, pressure, tilt and sample rate, to confirm a tablet works. */
function PenTest() {
  const [info, setInfo] = useState<{ type: string; pressure: number; tilt: string; hz: number } | null>(null);
  const times = useRef<number[]>([]);
  const onMove = (e: React.PointerEvent) => {
    if (e.buttons === 0 && e.pointerType !== "pen") return;
    const evs = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
    for (const ev of evs) times.current.push(ev.timeStamp);
    times.current = times.current.filter((t) => e.timeStamp - t < 1000);
    setInfo({
      type: e.pointerType,
      pressure: e.pressure,
      tilt: e.tiltX || e.tiltY ? `${e.tiltX}°, ${e.tiltY}°` : "—",
      hz: times.current.length,
    });
  };
  return (
    <Card className="space-y-3">
      <h2 className="font-bold">ペンテスト · Pen test</h2>
      <div
        onPointerMove={onMove}
        onPointerDown={onMove}
        style={{ touchAction: "none" }}
        className="grid h-32 place-items-center rounded-sm border border-dashed border-grid bg-bg text-sm text-ink-muted"
      >
        {info ? (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-ink">
            <dt className="text-ink-muted">Device</dt><dd>{info.type}</dd>
            <dt className="text-ink-muted">Pressure</dt><dd className="tabular-nums">{info.pressure.toFixed(2)}</dd>
            <dt className="text-ink-muted">Tilt</dt><dd>{info.tilt}</dd>
            <dt className="text-ink-muted">Samples/s</dt><dd className="tabular-nums">{info.hz}</dd>
          </dl>
        ) : (
          "Draw or hover here with your pen"
        )}
      </div>
      <p className="text-xs text-ink-muted">
        If the device shows “mouse” or pressure stays at 0.50 with a Wacom/XP-Pen/Huion, enable Windows Ink in the tablet driver settings.
      </p>
    </Card>
  );
}

/** Three horizontal guide strokes for the try-it pad (0–1 cell coords, matching the drawn lines). */
const line = (y: number): [number, number][] => Array.from({ length: 16 }, (_, k) => [(15 + (79 * k) / 15) / 109, y / 109]);
const PAD_GUIDE = [line(30), line(60), line(90)];

const SMOOTHING_LABEL: Record<Smoothing, string> = { off: "None", low: "Low", medium: "Medium", high: "High" };

/** Pen assist level (smoothing + magnetic guide), with a scratch pad to try it on a trace. */
function PenSmoothing({ settings, setSettings }: { settings: SettingsT; setSettings: (s: Partial<SettingsT>) => void }) {
  const [strokes, setStrokes] = useState<InputStroke[]>([]);
  return (
    <Card className="space-y-3">
      <label className="flex items-center justify-between gap-4">
        <span>
          <span className="block font-bold">筆の補正 · Pen assist</span>
          <span className="text-sm text-ink-muted">
            Steadies shaky lines and, in Trace and Hint, pulls your ink onto the guide stroke and finishes it along the
            guide. Higher = stronger pull. Grading always uses exactly what you wrote, so it never changes a result.
          </span>
        </span>
        <select
          value={settings.smoothing}
          onChange={(e) => setSettings({ smoothing: e.target.value as Smoothing })}
          className="rounded-sm border border-grid bg-bg px-2 py-1"
          aria-label="Pen assist"
        >
          {SMOOTHING_LEVELS.map((l) => <option key={l} value={l}>{SMOOTHING_LABEL[l]}</option>)}
        </select>
      </label>
      <div className="flex items-end gap-3">
        <div className="w-40">
          <InkCanvas strokes={strokes} onChange={setStrokes} smoothing={settings.smoothing} guide={PAD_GUIDE}>
            <path d="M15 30H94M15 60H94M15 90H94" stroke="var(--ai)" strokeOpacity={0.2} strokeWidth={3.2} strokeLinecap="round" fill="none" />
          </InkCanvas>
        </div>
        <div className="space-y-2">
          <p className="text-xs text-ink-muted">Try it here: trace the three lines, top to bottom.</p>
          <Button onClick={() => setStrokes([])} disabled={!strokes.length}>✕ Clear</Button>
        </div>
      </div>
    </Card>
  );
}
