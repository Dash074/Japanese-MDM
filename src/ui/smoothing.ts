import type { InputPoint, InputStroke } from "../core/types";

/**
 * Pen stabilization for the ink on screen (render-only: analysis and the saved attempt always
 * use the raw samples, so smoothing can never change a grade).
 *
 * Layers:
 *  1. Pressure smoothing: an exponential moving average, so line width doesn't flicker.
 *  2. Speed-adaptive 1€ filter (Casiez et al., CHI 2012): strong smoothing when the pen moves
 *     slowly (where jitter shows), little when it moves fast (where lag would show).
 *  3. Smooth curves: quadratic Béziers through the midpoints of the filtered samples.
 */
export type Smoothing = "off" | "low" | "medium" | "high";
export const SMOOTHING_LEVELS: Smoothing[] = ["off", "low", "medium", "high"];

type Params = {
  /** 1€ cutoff (Hz) at rest: lower = smoother when slow. */
  minCutoff: number;
  /** How fast the cutoff rises with speed (per px/s): higher = less lag when fast. */
  beta: number;
  /** Pressure EMA weight of the newest sample (1 = no smoothing). */
  pressure: number;
};

const PARAMS: Record<Smoothing, Params | null> = {
  off: null,
  low: { minCutoff: 6, beta: 0.04, pressure: 0.5 },
  medium: { minCutoff: 3, beta: 0.02, pressure: 0.3 },
  high: { minCutoff: 1.5, beta: 0.01, pressure: 0.2 },
};

/** Cutoff (Hz) for the speed estimate. */
const D_CUTOFF = 1;

const alpha = (cutoff: number, dt: number) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));

/** A stateful filter for one stroke: feed raw points in order, get smoothed points back. */
export function smoother(level: Smoothing): (p: InputPoint) => InputPoint {
  const k = PARAMS[level];
  if (!k) return (p) => p;
  let prev: { x: number; y: number; t: number; dx: number; dy: number; p?: number } | null = null;
  return (pt) => {
    if (!prev) {
      prev = { x: pt.x, y: pt.y, t: pt.t, dx: 0, dy: 0, p: pt.p };
      return pt;
    }
    // Seconds since the last sample; coalesced samples can share a timestamp.
    let dt = (pt.t - prev.t) / 1000;
    if (!(dt > 0)) dt = 1 / 240;
    else if (dt > 1) dt = 1;
    const ad = alpha(D_CUTOFF, dt);
    const dx = prev.dx + ad * ((pt.x - prev.x) / dt - prev.dx);
    const dy = prev.dy + ad * ((pt.y - prev.y) / dt - prev.dy);
    const a = alpha(k.minCutoff + k.beta * Math.hypot(dx, dy), dt);
    const x = prev.x + a * (pt.x - prev.x);
    const y = prev.y + a * (pt.y - prev.y);
    const p = pt.p === undefined || prev.p === undefined ? pt.p : prev.p + k.pressure * (pt.p - prev.p);
    prev = { x, y, t: pt.t, dx, dy, p };
    return p === undefined ? { ...pt, x, y } : { ...pt, x, y, p };
  };
}

/**
 * The on-screen version of a finished stroke. It starts and ends exactly where the pen
 * touched down and lifted (the filter lags a little, so the raw last point is appended).
 */
export function smoothStroke(s: InputStroke, level: Smoothing): InputStroke {
  if (!PARAMS[level] || s.length < 3) return s;
  const f = smoother(level);
  const out = s.map(f);
  const last = s[s.length - 1];
  out[out.length - 1] = { ...out[out.length - 1], x: last.x, y: last.y };
  return out;
}

/** Layer 3 is on for every level except "off". */
export const usesCurves = (level: Smoothing) => level !== "off";

const mid = (a: InputPoint, b: InputPoint) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * Draw piece `i` of a curved stroke: the part that becomes final once point `i` exists.
 * i = 1: straight from the first point to the first midpoint; i ≥ 2: a quadratic curve from
 * midpoint(i-2, i-1) through point i-1 to midpoint(i-1, i). The tail (last midpoint → last
 * point) is drawn by `drawTail`.
 */
export function drawCurvePiece(ctx: CanvasRenderingContext2D, s: InputStroke, i: number, width: (p: InputPoint) => number) {
  ctx.beginPath();
  if (i === 1) {
    const m = mid(s[0], s[1]);
    ctx.lineWidth = (width(s[0]) + width(s[1])) / 2;
    ctx.moveTo(s[0].x, s[0].y);
    ctx.lineTo(m.x, m.y);
  } else {
    const a = mid(s[i - 2], s[i - 1]);
    const b = mid(s[i - 1], s[i]);
    ctx.lineWidth = width(s[i - 1]);
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo(s[i - 1].x, s[i - 1].y, b.x, b.y);
  }
  ctx.stroke();
}

export function drawTail(ctx: CanvasRenderingContext2D, s: InputStroke, width: (p: InputPoint) => number) {
  const n = s.length;
  if (n < 2) return;
  const m = mid(s[n - 2], s[n - 1]);
  ctx.beginPath();
  ctx.lineWidth = (width(s[n - 2]) + width(s[n - 1])) / 2;
  ctx.moveTo(m.x, m.y);
  ctx.lineTo(s[n - 1].x, s[n - 1].y);
  ctx.stroke();
}
