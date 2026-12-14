"use client";

import { X } from "lucide-react";
import { useRef } from "react";
import { Drawer as Vaul } from "vaul";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function Drawer(props: React.ComponentProps<typeof Vaul.Root>) {
  return <Vaul.Root autoFocus {...props} />;
}
export const DrawerClose = Vaul.Close;
export const DrawerTitle = Vaul.Title;
export const DrawerDescription = Vaul.Description;

/** Every sheet opens with this: the title and a close button centred on it. `className` styles the title. */
export function SheetHeader({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Vaul.Title className={cn("min-w-0 flex-1 text-2xl", className)}>{children}</Vaul.Title>
      <Vaul.Close asChild>
        <Button size="icon" variant="ghost" aria-label="Close">
          <X className="size-5" aria-hidden />
        </Button>
      </Vaul.Close>
    </div>
  );
}

export function DrawerContent({ className, children, onOpenAutoFocus, onCloseAutoFocus, ...props }: React.ComponentProps<typeof Vaul.Content>) {
  // Sheets opened from state have no trigger for focus to return to: remember who had it as the sheet opens.
  const opener = useRef<Element | null>(null);
  return (
    <Vaul.Portal>
      <Vaul.Overlay className="fixed inset-0 z-50 bg-black/65" />
      <Vaul.Content
        className={cn("fixed inset-x-0 bottom-0 z-50 mx-auto flex h-auto! max-h-[92dvh]! w-full max-w-lg flex-col rounded-t-lg border-t border-line bg-surface text-fg shadow-sheet outline-none", className)}
        onOpenAutoFocus={(event) => {
          opener.current = document.activeElement;
          onOpenAutoFocus?.(event);
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          const back = opener.current;
          if (event.defaultPrevented || !(back instanceof HTMLElement) || !back.isConnected || back === document.body) return;
          event.preventDefault();
          back.focus();
        }}
        {...props}
      >
        <div aria-hidden className="flex h-11 shrink-0 items-start justify-center pt-3">
          <div className="h-1.5 w-12 rounded-full bg-line" />
        </div>
        {/* no-drag: a swipe in the content scrolls it instead of dragging the whole sheet away. */}
        <div data-vaul-no-drag="" className="overflow-y-auto overscroll-contain px-5 pt-1 pb-[calc(env(safe-area-inset-bottom)+1.25rem)]">
          {children}
        </div>
      </Vaul.Content>
    </Vaul.Portal>
  );
}
