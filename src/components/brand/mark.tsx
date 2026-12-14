/** Birit mark geometry (viewBox 0 0 48 48): one source for the app, the icon renderers and the committed SVGs. */
export const MARK_BARS = [
  { x: 7, y: 28, h: 14 },
  { x: 20, y: 18, h: 24 },
  { x: 33, y: 14, h: 28 },
];
export const MARK_BAR_W = 9;
export const MARK_BAR_R = 4.5;
/** The note on top of the tallest bar. */
export const MARK_NOTE = { cx: 37.5, cy: 7, r: 3.8 };

/**
 * Three ascending rounded bars (a level meter, a rising vocal line) and a note on the tallest. Pure and hook-free so
 * satori (icon images) can take it as a plain call, `{MarkShapes(...)}`; React DOM callers use `<MarkShapes/>`.
 */
export function MarkShapes({ bars, accent }: { bars: string; accent: string }) {
  return (
    <>
      {MARK_BARS.map((b, i) => (
        <rect key={b.x} x={b.x} y={b.y} width={MARK_BAR_W} height={b.h} rx={MARK_BAR_R} fill={i === MARK_BARS.length - 1 ? accent : bars} />
      ))}
      <circle cx={MARK_NOTE.cx} cy={MARK_NOTE.cy} r={MARK_NOTE.r} fill={accent} />
    </>
  );
}
