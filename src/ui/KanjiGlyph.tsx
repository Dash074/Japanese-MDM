import type { KanjiEntry } from "../core/types";

type Props = {
  entry: KanjiEntry;
  /** Draw only the first n strokes. */
  upTo?: number;
  /** Draw only stroke n (0-based): the progressive hint. */
  only?: number;
  color?: string;
  opacity?: number;
  numbers?: boolean;
  /** Stroke-order animation; seconds per stroke. */
  animate?: number;
  /** Ref stroke index → highlight colour. */
  highlight?: Record<number, string>;
  /** Render as a bare <g> for embedding inside another 109×109 SVG. */
  bare?: boolean;
  className?: string;
};

/** Reference kanji from KanjiVG paths (viewBox 109×109). */
export function KanjiGlyph({ entry, upTo, only, color = "var(--ink)", opacity = 1, numbers, animate, highlight = {}, bare, className }: Props) {
  const all = entry.strokes.map((s, i) => ({ ...s, i }));
  const strokes = only !== undefined ? all.slice(only, only + 1) : all.slice(0, upTo ?? all.length);
  const g = (
    <g opacity={opacity} fill="none" strokeLinecap="round" strokeLinejoin="round">
      {strokes.map(({ d, i }) => (
        <path
          key={`${entry.char}-${i}-${animate ?? 0}`}
          d={d}
          stroke={highlight[i] ?? color}
          strokeWidth={highlight[i] ? 4.5 : 3.2}
          pathLength={1}
          style={
            animate
              ? // Dash 1 + gap 2, offset just past 1: nothing of a pending stroke shows (a "1 1" pattern
                // leaves a zero-length dash at the path's end, which round caps draw as a dot).
                { strokeDasharray: "1 2", strokeDashoffset: 1.05, animation: `draw ${animate}s ease-in-out ${i * animate}s forwards` }
              : undefined
          }
        />
      ))}
      {numbers &&
        strokes.map(({ points, i }) => {
          const [x, y] = points[0];
          return (
            <text key={`n${i}`} x={x * 109 - 3} y={y * 109 - 2} fontSize="6.5" fill="var(--shu)" stroke="none"
              fontFamily="Zen Kaku Gothic New, sans-serif" fontWeight={700} textAnchor="end">
              {i + 1}
            </text>
          );
        })}
    </g>
  );
  if (bare) return g;
  return (
    <svg viewBox="0 0 109 109" className={className} role="img" aria-label={`Kanji ${entry.char}`}>
      {g}
    </svg>
  );
}
