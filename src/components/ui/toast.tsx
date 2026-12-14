"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";

const TOAST_MS = 6000;
const SLOW_DOWN = "Slow down a little — try again in a moment.";

interface ToastItem {
  id: number;
  text: React.ReactNode;
  error: boolean;
  undo?: () => void;
}
interface Toasts {
  show: (text: React.ReactNode, undo?: () => void) => void;
  /** Turn any thrown error into a plain-words error toast. */
  fail: (error: unknown) => void;
}

const ToastContext = createContext<Toasts | null>(null);

export const useToast = () => {
  const toasts = useContext(ToastContext);
  if (!toasts) throw new Error("useToast needs a ToastProvider");
  return toasts;
};

export function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.status === 429 ? SLOW_DOWN : error.message;
  return "That didn’t work. Try again.";
}

/** One toast at a time, above the bottom nav. It stays while a finger or the keyboard is on it. */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<ToastItem | null>(null);
  const [held, setHeld] = useState(false);
  const next = useRef(0);

  const push = useCallback((text: React.ReactNode, error: boolean, undo?: () => void) => {
    setHeld(false);
    setToast({ id: (next.current += 1), text, error, undo });
  }, []);
  const api = useMemo<Toasts>(() => ({ show: (text, undo) => push(text, false, undo), fail: (error) => push(errorText(error), true) }), [push]);

  const id = toast?.id;
  useEffect(() => {
    if (id === undefined || held) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [id, held]);

  const card = (item: ToastItem) => (
    <div
      key={item.id}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      className={cn("pointer-events-auto flex min-h-12 items-center gap-3 rounded-xl border px-4 py-2 shadow-card", item.error ? "border-bad bg-bad-wash text-ink" : "border-rule bg-raise text-ink")}
    >
      <p className="min-w-0 flex-1 break-words">{item.text}</p>
      {item.undo ? (
        <button
          type="button"
          className="min-h-11 shrink-0 cursor-pointer rounded-full px-3 font-semibold text-magenta-ink"
          onClick={() => {
            item.undo?.();
            setToast(null);
          }}
        >
          Undo
        </button>
      ) : null}
    </div>
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      {/* Both live regions stay mounted and only their content changes, so screen readers announce every toast. */}
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.25rem)] z-60 mx-auto w-full max-w-lg px-4">
        <div role="status">{toast && !toast.error ? card(toast) : null}</div>
        <div role="alert">{toast?.error ? card(toast) : null}</div>
      </div>
    </ToastContext.Provider>
  );
}
