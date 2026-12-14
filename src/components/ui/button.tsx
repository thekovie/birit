import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

// 44px minimum touch target. One primary per screen; everything else is outline or ghost.
export const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 rounded-md font-semibold whitespace-nowrap transition-[background-color,transform,box-shadow] duration-150 ease-out active:scale-[0.97] disabled:pointer-events-none",
  {
    variants: {
      variant: {
        // Disabled primary drops the brand colour: faded olive with white text read as broken, not unavailable.
        primary: "bg-primary text-on-primary hover:bg-primary/90 disabled:bg-elevated disabled:text-fg-muted",
        outline: "border-[1.5px] border-line-strong bg-surface text-fg hover:bg-elevated disabled:opacity-45",
        ghost: "text-fg hover:bg-fg/10 disabled:opacity-45",
        danger: "border-[1.5px] border-bad text-bad hover:bg-bad-wash disabled:opacity-45",
      },
      size: {
        md: "min-h-11 px-5 text-[0.95rem]",
        lg: "min-h-13 px-7 text-base",
        icon: "size-11",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export type ButtonProps = React.ComponentProps<"button"> & VariantProps<typeof buttonVariants>;

export function Button({ className, variant, size, type = "button", ...props }: ButtonProps) {
  return <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
