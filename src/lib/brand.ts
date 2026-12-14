/** Product copy used by metadata and the manifest. One place, so a rename is this file plus the icon regeneration. */
export const BRAND = {
  name: "Birit",
  tagline: "Your phone is the songbook. Your TV is the karaoke machine.",
  description: "Join the party with your phone, line up your songs, and sing. No app to install.",
  locale: "en_PH",
} as const;

/** Hex twins of the design tokens (src/app/globals.css), for places CSS variables cannot reach (icons, manifest, theme-color). */
export const BRAND_HEX = {
  night: "#0e1024",
  magenta: "#d4207f",
  magentaSoft: "#ff6fb1",
  jeepney: "#ffd23f",
  text: "#f4f1fa",
} as const;
