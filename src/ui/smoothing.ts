import type { InputPoint, InputStroke } from "../core/types";

/**
 * Pen assist for the ink on screen (render-only: analysis and the saved attempt always use the
 * raw samples, so assist can never change a grade).
 *
 * Layers:
 *  1. Pressure smoothing: an exponential moving average, so line width doesn't flicker.
 *  2. Speed-adaptive 1€ filter (Casiez et al., CHI 2012): strong smoothing when the pen moves
 *     slowly (where jitter shows), little when it moves fast (where lag would show).
 *  3. Smooth curves: quadratic Béziers through the midpoints of the filtered samples.
 *  4. Magnetic guide (only where a guide stroke is shown): ink near the expected stroke is pulled
 *     onto it, and a stroke that nearly reaches the guide's end is completed along it.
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
 * The on-screen version of a finished stroke. Without a guide it starts and ends exactly where
 * the pen touched down and lifted (the filter lags a little, so the lift point is used raw).
 */
export function smoothStroke(s: InputStroke, level: Smoothing, guide?: [number, number][], size = 0): InputStroke {
  if (!PARAMS[level] || s.length < 2) return s;
  const a = penAssist(level, guide, size);
  const out = s.slice(0, -1).map(a.push);
  out.push(...a.end(s[s.length - 1]));
  return out;
}

/** Magnetic guide strength (share of the gap closed), capture radius and completion point. */
type Magnet = {
  /** Share of the distance to the guide removed, at the core of the capture zone. */
  strength: number;
  /** Capture radius as a fraction of the cell: farther ink is left alone. */
  radius: number;
  /** Progress along the guide (0–1) from which a lifted stroke is completed to its end. */
  complete: number;
};

const MAGNET: Record<Smoothing, Magnet | null> = {
  off: null,
  low: { strength: 0.35, radius: 0.07, complete: 0.92 },
  medium: { strength: 0.6, radius: 0.1, complete: 0.85 },
  high: { strength: 0.85, radius: 0.13, complete: 0.75 },
};

type Pt = { x: number; y: number };
type Track = { pts: Pt[]; cum: number[]; total: number };

function track(ref: [number, number][], size: number): Track {
  const pts = ref.map(([x, y]) => ({ x: x * size, y: y * size }));
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  return { pts, cum, total: cum[cum.length - 1] };
}

/** Nearest point to p on the part of the guide between arc lengths a and b. */
function nearest(t: Track, p: Pt, a: number, b: number) {
  a = Math.max(0, a);
  b = Math.min(t.total, b);
  let best = { s: a, q: t.pts[0], d: Infinity };
  for (let i = 0; i + 1 < t.pts.length; i++) {
    const c0 = t.cum[i], c1 = t.cum[i + 1], len = c1 - c0;
    if (c1 < a || c0 > b || len === 0) continue;
    const A = t.pts[i], B = t.pts[i + 1];
    const proj = ((p.x - A.x) * (B.x - A.x) + (p.y - A.y) * (B.y - A.y)) / len;
    const tau = Math.min(Math.min(b, c1) - c0, Math.max(Math.max(a, c0) - c0, proj));
    const q = { x: A.x + ((B.x - A.x) * tau) / len, y: A.y + ((B.y - A.y) * tau) / len };
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    if (d < best.d) best = { s: c0 + tau, q, d };
  }
  return best;
}

/** Guide points from arc length a to the end. */
function rest(t: Track, a: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < t.pts.length; i++) if (t.cum[i] > a) out.push(t.pts[i]);
  return out;
}

/** 1 inside half the radius, easing to 0 at the radius. */
const falloff = (x: number) => (x <= 0.5 ? 1 : x >= 1 ? 0 : 1 - ((x - 0.5) * 2) ** 2 * (3 - 4 * (x - 0.5)));

/**
 * Display filter for one stroke: smoothing, plus the magnetic guide when `guide` (the expected
 * reference stroke, in 0–1 cell coordinates) is given. Progress along the guide only moves
 * locally, so a stroke that bends back on itself isn't pulled onto the wrong part.
 */
export function penAssist(level: Smoothing, guide?: [number, number][], size = 0) {
  const smooth = smoother(level);
  const m = MAGNET[level];
  const t = m && guide && guide.length > 1 && size > 0 ? track(guide, size) : null;
  const R = m ? m.radius * size : 0;
  let s = -1;
  let lastD = Infinity;
  const pull = (p: InputPoint): InputPoint => {
    if (!t || !m) return p;
    const n = s < 0 ? nearest(t, p, 0, t.total / 2) : nearest(t, p, s - 0.08 * t.total, s + Math.max(0.3 * t.total, 4 * R));
    s = n.s;
    lastD = n.d;
    const w = m.strength * falloff(n.d / R);
    return w > 0 ? { ...p, x: p.x + w * (n.q.x - p.x), y: p.y + w * (n.q.y - p.y) } : p;
  };
  return {
    push: (raw: InputPoint) => pull(smooth(raw)),
    /** The pen-lift point (without filter lag) and, if the pen nearly reached the guide's end, the rest of the guide. */
    end: (raw: InputPoint): InputStroke => {
      const last = pull(raw);
      if (!t || !m || s < m.complete * t.total || lastD > R) return [last];
      return [last, ...rest(t, s).map((q) => ({ ...raw, x: q.x, y: q.y }))];
    },
  };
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
