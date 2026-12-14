/** Birit mark geometry (viewBox 0 0 48 48): "lifted tittle", the two i's of the name as two people, one lifting a note. */
export const MARK_STEMS = [
  { x: 9, y: 20, w: 10, h: 22, r: 3 },
  { x: 29, y: 20, w: 10, h: 22, r: 3 },
];
export const MARK_DOTS = [
  { cx: 14, cy: 12, r: 5, accent: false },
  { cx: 34, cy: 5.5, r: 5, accent: true },
];

/** Wordmark geometry in em, for any renderer: Manrope 800 lowercase with dotless i's and drawn dots (the second one lifted). */
export const WORDMARK = { tracking: -0.045, dot: { size: 0.17, top: 0.1, lift: 0.2 } };

/**
 * Pure and hook-free so satori (icon images) can take it as a plain call, `{MarkShapes(...)}`; React DOM callers use
 * `<MarkShapes/>`. `fg` colours the stems and the first dot, `accent` the lifted dot.
 */
export function MarkShapes({ fg, accent }: { fg: string; accent: string }) {
  return (
    <>
      {MARK_STEMS.map((s) => (
        <rect key={s.x} x={s.x} y={s.y} width={s.w} height={s.h} rx={s.r} fill={fg} />
      ))}
      {MARK_DOTS.map((d) => (
        <circle key={d.cx} cx={d.cx} cy={d.cy} r={d.r} fill={d.accent ? accent : fg} />
      ))}
    </>
  );
}
