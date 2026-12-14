/** Product copy used by metadata and the manifest. One place, so a rename is this file plus the icon regeneration. */
export const BRAND = {
  name: "Birit",
  tagline: "Your phone is the songbook. Your TV is the karaoke machine.",
  description: "Turn any TV into a karaoke night. Guests join from their phones, line up songs, and take turns fairly. No app to install.",
  locale: "en_PH",
} as const;

/** Hex twins of the design tokens (src/app/globals.css), for places CSS variables cannot reach (icons, manifest, theme-color). */
export const BRAND_HEX = {
  bg: "#141714",
  bgStage: "#0c0e0c",
  primary: "#c9f75d",
  primaryLight: "#496c16",
  bgLight: "#f5f7f2",
  fg: "#f5f7f2",
  fgMuted: "#a1ab9f",
  lineStrong: "#6b786a",
  lineStrongLight: "#828c80",
} as const;
