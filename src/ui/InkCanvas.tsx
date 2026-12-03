import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Device, InputPoint, InputStroke } from "../core/types";
import { drawCurvePiece, drawTail, penAssist, smoothStroke, usesCurves, type Smoothing } from "./smoothing";

type Props = {
  strokes: InputStroke[];
  onChange: (strokes: InputStroke[], device: Device) => void;
  onStrokeEnd?: (strokes: InputStroke[], device: Device) => void;
  disabled?: boolean;
  /** Layers drawn under the ink (grid, trace guide). Rendered in a 109×109 viewBox. */
  children?: ReactNode;
  onSize?: (px: number) => void;
  /** Pen assist for the ink on screen; strokes passed to onChange stay raw. */
  smoothing?: Smoothing;
  /** Reference strokes (0–1 cell coords) the ink is magnetically pulled onto, stroke n onto guide[n]. Only pass where the guide is visible. */
  guide?: [number, number][][];
};

/** Touches within this long after any pen activity (contact or hover) are treated as a resting palm. */
const PALM_WINDOW_MS = 800;
/** Samples closer than this (CSS px) to the previous one are dropped. */
const MIN_STEP = 0.75;

const deviceOf = (type: string): Device => (type === "pen" ? "pen" : type === "touch" ? "touch" : "mouse");

/** Scale strokes from an old canvas size to a new one (strokes are stored in CSS px). */
export function rescaleStrokes(strokes: InputStroke[], from: number, to: number): InputStroke[] {
  if (!from || !to || from === to) return strokes;
  const k = to / from;
  return strokes.map((s) => s.map((p) => ({ ...p, x: p.x * k, y: p.y * k })));
}

/**
 * Square writing surface. Captures pen / touch / mouse via Pointer Events,
 * including coalesced high-rate samples and pressure/tilt (FR-04, NFR-02).
 *
 * Only the pointer that started a stroke can extend or end it, so a resting palm or a
 * second finger can't splice points into (or cut short) the stroke being written. A pen
 * takes precedence over a touch stroke that is still in progress.
 */
export function InkCanvas({ strokes, onChange, onStrokeEnd, disabled, children, onSize, smoothing = "off", guide }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState(0);
  const current = useRef<InputStroke | null>(null);
  /** On-screen (smoothed) version of `current`, and the filter producing it. */
  const live = useRef<InputStroke>([]);
  const filter = useRef<(p: InputPoint) => InputPoint>((p) => p);
  const guideRef = useRef(guide);
  guideRef.current = guide;
  /** Smoothed versions of committed strokes (keyed by the raw stroke). */
  const smoothed = useRef(new WeakMap<InputStroke, InputStroke>());
  /** pointerId of the pointer drawing `current`. */
  const active = useRef<number | null>(null);
  const device = useRef<Device>("mouse");
  const lastPen = useRef(-Infinity);
  const ink = useRef("#1e1b18");
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;
  const sizeRef = useRef(size);
  const cb = useRef({ onChange, onStrokeEnd });
  cb.current = { onChange, onStrokeEnd };

  const width = useCallback((p: InputPoint) => {
    const base = Math.max(3, size * 0.022);
    return device.current === "pen" && p.p !== undefined ? base * (0.45 + 0.9 * p.p) : base;
  }, [size]);

  const drawSegment = useCallback((ctx: CanvasRenderingContext2D, a: InputPoint, b: InputPoint) => {
    ctx.lineWidth = (width(a) + width(b)) / 2;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }, [width]);

  const curves = usesCurves(smoothing);
  useEffect(() => {
    smoothed.current = new WeakMap();
  }, [smoothing, guide, size]);

  /** Draw a whole stroke (already smoothed) the way it was drawn live. */
  const drawStroke = useCallback((ctx: CanvasRenderingContext2D, s: InputStroke) => {
    if (s.length === 1) {
      ctx.beginPath();
      ctx.arc(s[0].x, s[0].y, width(s[0]) / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    if (!curves) {
      for (let i = 1; i < s.length; i++) drawSegment(ctx, s[i - 1], s[i]);
      return;
    }
    for (let i = 1; i < s.length; i++) drawCurvePiece(ctx, s, i, width);
    drawTail(ctx, s, width);
  }, [curves, width, drawSegment]);

  const redraw = useCallback(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    ink.current = getComputedStyle(document.documentElement).getPropertyValue("--ink").trim() || "#1e1b18";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    ctx.strokeStyle = ink.current;
    ctx.fillStyle = ink.current;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    strokesRef.current.forEach((s, i) => {
      let v = smoothed.current.get(s);
      if (!v) smoothed.current.set(s, (v = smoothStroke(s, smoothing, guideRef.current?.[i], size)));
      drawStroke(ctx, v);
    });
    if (current.current) drawStroke(ctx, live.current);
  }, [size, smoothing, drawStroke]);

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const px = Math.floor(e.contentRect.width);
      setSize(px);
      onSize?.(px);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [onSize]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !size) return;
    // Strokes are in CSS px: when the cell is resized (window resize, tablet rotation),
    // scale what has been written so it stays aligned with the grid and the guide.
    const prev = sizeRef.current;
    sizeRef.current = size;
    if (prev && prev !== size) {
      if (current.current) current.current = rescaleStrokes([current.current], prev, size)[0];
      if (strokesRef.current.length) {
        strokesRef.current = rescaleStrokes(strokesRef.current, prev, size);
        cb.current.onChange(strokesRef.current, device.current);
      }
    }
    const dpr = window.devicePixelRatio || 1;
    c.width = size * dpr;
    c.height = size * dpr;
    redraw();
  }, [size, redraw]);

  useEffect(redraw, [strokes, guide, redraw]);

  // Re-ink when the theme changes (explicit toggle or OS light/dark switch).
  useEffect(() => {
    const mo = new MutationObserver(redraw);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    mq?.addEventListener?.("change", redraw);
    return () => {
      mo.disconnect();
      mq?.removeEventListener?.("change", redraw);
    };
  }, [redraw]);

  const toPoint = (e: PointerEvent, r: DOMRect): InputPoint => {
    const pt: InputPoint = { x: e.clientX - r.left, y: e.clientY - r.top, t: e.timeStamp };
    if (e.pointerType === "pen") {
      pt.p = e.pressure;
      if (e.tiltX || e.tiltY) {
        pt.tiltX = e.tiltX;
        pt.tiltY = e.tiltY;
      }
    }
    return pt;
  };

  /** Abandon the stroke in progress without committing it. */
  const abort = () => {
    current.current = null;
    live.current = [];
    active.current = null;
    redraw();
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    const type = e.pointerType;
    if (type === "pen") lastPen.current = e.timeStamp;
    if (type === "mouse" && e.button !== 0) return;
    // Palm rejection: ignore touches while a pen is (or was just) in use.
    if (type === "touch" && e.timeStamp - lastPen.current < PALM_WINDOW_MS) return;
    if (current.current) {
      // A pen beats a touch stroke already in progress (usually the palm landed first).
      if (type === "pen" && device.current === "touch") abort();
      else return;
    }
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone (InvalidPointerId): keep drawing without capture */
    }
    active.current = e.pointerId;
    device.current = deviceOf(type);
    current.current = [toPoint(e.nativeEvent, e.currentTarget.getBoundingClientRect())];
    filter.current = penAssist(smoothing, guideRef.current?.[strokesRef.current.length], sizeRef.current).push;
    live.current = [filter.current(current.current[0])];
    redraw();
  };

  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // Pen hover counts as pen activity for palm rejection.
    if (e.pointerType === "pen") lastPen.current = e.timeStamp;
    const s = current.current;
    if (!s || e.pointerId !== active.current) return;
    const ctx = e.currentTarget.getContext("2d")!;
    ctx.strokeStyle = ink.current;
    const r = e.currentTarget.getBoundingClientRect();
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const ev of events.length ? events : [e.nativeEvent]) {
      const pt = toPoint(ev, r);
      const prev = s[s.length - 1];
      if (Math.hypot(pt.x - prev.x, pt.y - prev.y) < MIN_STEP) continue;
      s.push(pt);
      const v = live.current;
      v.push(filter.current(pt));
      if (curves) drawCurvePiece(ctx, v, v.length - 1, width);
      else drawSegment(ctx, v[v.length - 2], v[v.length - 1]);
    }
  };

  const onUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const s = current.current;
    if (!s || e.pointerId !== active.current) return;
    // The browser/OS cancelled a touch (e.g. it decided it was a palm): drop it.
    if (e.type === "pointercancel" && device.current === "touch") return abort();
    current.current = null;
    active.current = null;
    live.current = [];
    if (e.type === "pointerup") {
      const pt = toPoint(e.nativeEvent, e.currentTarget.getBoundingClientRect());
      const prev = s[s.length - 1];
      if (s.length === 1 || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= MIN_STEP) s.push(pt);
    }
    const next = [...strokesRef.current, s];
    onChange(next, device.current);
    onStrokeEnd?.(next, device.current);
  };

  return (
    <div ref={wrap} className="relative aspect-square w-full select-none rounded-sm bg-surface shadow-[0_1px_0_var(--grid),0_8px_24px_-12px_rgba(0,0,0,0.25)]">
      <svg viewBox="0 0 109 109" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
        <GenkoGrid />
        {children}
      </svg>
      <canvas
        ref={canvas}
        className="absolute inset-0 h-full w-full touch-none"
        style={{ touchAction: "none", cursor: disabled ? "default" : "crosshair" }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onContextMenu={(e) => e.preventDefault()}
        aria-label="Writing area"
      />
    </div>
  );
}

/** 練習帳 practice-paper cell: border + dashed 十字 cross guides. */
export function GenkoGrid() {
  return (
    <g stroke="var(--grid)" fill="none">
      <rect x="0.75" y="0.75" width="107.5" height="107.5" strokeWidth="1.5" />
      <path d="M54.5 2V107M2 54.5H107" strokeWidth="0.8" strokeDasharray="3 3" />
    </g>
  );
}
