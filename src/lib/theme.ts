import { BRAND_HEX } from "@/lib/brand";

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_COOKIE = "birit-theme";

export function parseTheme(value: string | undefined): Theme {
  return THEMES.find((t) => t === value) ?? "system";
}

/** Saves the choice in a cookie (the server reads it on the next request, one year) and applies it to the page now. */
export function applyTheme(theme: Theme) {
  document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=31536000; SameSite=Lax`;
  document.documentElement.dataset.theme = theme;
  // The room is one long-lived page, so the browser bar must follow now, not on the next load.
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.remove());
  const colors = theme === "system" ? [[BRAND_HEX.bgLight, "(prefers-color-scheme: light)"], [BRAND_HEX.bg, "(prefers-color-scheme: dark)"]] : [[theme === "light" ? BRAND_HEX.bgLight : BRAND_HEX.bg]];
  for (const [color, media] of colors) {
    const meta = document.createElement("meta");
    meta.name = "theme-color";
    meta.content = color;
    if (media) meta.media = media;
    document.head.append(meta);
  }
}
