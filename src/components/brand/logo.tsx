import { MarkShapes, WORDMARK } from "@/components/brand/mark";
import { BRAND } from "@/lib/brand";
import { cn } from "@/lib/utils";

const MARK_VIEWBOX = { x: 9, w: 30, h: 48 };

// Cropped to the ink horizontally so the mark sits flush with the text it aligns to; callers size it by height (size-*), width follows.
export function LogoMark({ className, title }: { className?: string; title?: string }) {
  return (
    <svg
      viewBox={`${MARK_VIEWBOX.x} 0 ${MARK_VIEWBOX.w} ${MARK_VIEWBOX.h}`}
      style={{ width: "auto", aspectRatio: `${MARK_VIEWBOX.w} / ${MARK_VIEWBOX.h}` }}
      className={cn("shrink-0", className)} role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <MarkShapes fg="var(--fg)" accent="var(--accent-ink)" />
    </svg>
  );
}

const { size, top, lift } = WORDMARK.dot;

function Dotless({ raised, accent }: { raised?: boolean; accent?: boolean }) {
  return (
    <span className="relative inline-block">
      ı
      <span
        className={cn("absolute left-1/2 -translate-x-1/2 rounded-full", accent ? "bg-accent-ink" : "bg-current")}
        style={{ width: `${size}em`, height: `${size}em`, top: `${raised ? top - lift : top}em` }}
      />
    </span>
  );
}

/** Lowercase `birit` (dotless i's, drawn dots) as the graphic; the name itself stays "Birit" for assistive tech. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <LogoMark className="size-[1.6em]" />
      <span role="img" aria-label={BRAND.name} className="font-display text-[1.6em] leading-none font-extrabold" style={{ letterSpacing: `${WORDMARK.tracking}em` }}>
        <span aria-hidden>
          b<Dotless />r<Dotless raised accent />t
        </span>
      </span>
    </span>
  );
}
