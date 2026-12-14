"use client";

import { useState } from "react";
import { applyTheme, parseTheme, THEMES, type Theme } from "@/lib/theme";
import { cn } from "@/lib/utils";

const LABELS: Record<Theme, string> = { system: "System", light: "Light", dark: "Dark" };

/** Theme: System / Light / Dark. Stored in a cookie so the server renders the right colours; applied at once. */
export function ThemeControl() {
  const [theme, setTheme] = useState<Theme>(() => parseTheme(document.documentElement.dataset.theme));
  function pick(next: Theme) {
    setTheme(next);
    applyTheme(next);
  }
  return (
    <div className="mt-6">
      <h3 id="theme-title" className="text-lg">
        Theme
      </h3>
      <div role="radiogroup" aria-labelledby="theme-title" className="mt-2 grid grid-cols-3 gap-1 rounded-md border-[1.5px] border-line-strong p-1">
        {THEMES.map((t) => (
          <label key={t} className="relative">
            <input type="radio" name="theme" value={t} checked={theme === t} onChange={() => pick(t)} className="peer sr-only" />
            <span className={cn("flex min-h-11 cursor-pointer items-center justify-center rounded-sm font-semibold peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring", theme === t ? "bg-primary text-on-primary" : "text-fg hover:bg-elevated")}>
              {LABELS[t]}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}
