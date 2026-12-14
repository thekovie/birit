import { cn } from "@/lib/utils";

export function Input({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "min-h-11 w-full rounded-md border-[1.5px] border-line-strong bg-surface px-3.5 text-base text-fg placeholder:text-fg-muted aria-invalid:border-bad disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
