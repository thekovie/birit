import { MarkShapes } from "@/components/brand/mark";
import { BRAND } from "@/lib/brand";
import { cn } from "@/lib/utils";

export function LogoMark({ className, title }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={cn("shrink-0", className)} role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <MarkShapes bars="var(--magenta)" accent="var(--jeepney)" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <LogoMark className="size-[1.6em]" />
      <span className="font-display text-[1.6em] leading-none font-extrabold tracking-wide uppercase">{BRAND.name}</span>
    </span>
  );
}
