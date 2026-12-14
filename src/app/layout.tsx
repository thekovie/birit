import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import localFont from "next/font/local";
import { getEnv } from "@/env";
import { SwRegister } from "@/components/sw-register";
import { BRAND, BRAND_HEX } from "@/lib/brand";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";
import "./globals.css";

// Self-hosted variable fonts (OFL, files in ./fonts): no request to Google at build or run time.
const manrope = localFont({ src: "./fonts/manrope-latin-wght-normal.woff2", weight: "600 800", variable: "--font-manrope", display: "swap" });
const geist = localFont({ src: "./fonts/geist-latin-wght-normal.woff2", weight: "400 600", variable: "--font-geist", display: "swap" });

// The public address comes from the runtime environment (not available when the image is built), so pages render per request.
export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return {
    metadataBase: new URL(getEnv().APP_URL),
    title: { default: `${BRAND.name} · ${BRAND.tagline}`, template: `%s · ${BRAND.name}` },
    description: BRAND.description,
    openGraph: { siteName: BRAND.name, locale: BRAND.locale, type: "website", title: `${BRAND.name} · ${BRAND.tagline}`, description: BRAND.description },
    twitter: { card: "summary_large_image", title: `${BRAND.name} · ${BRAND.tagline}`, description: BRAND.description },
    applicationName: BRAND.name,
    appleWebApp: { capable: true, title: BRAND.name, statusBarStyle: "default" },
    formatDetection: { telephone: false },
  };
}

// The theme cookie decides the browser chrome colour; "system" follows the OS per scheme.
export async function generateViewport(): Promise<Viewport> {
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  const light = { color: BRAND_HEX.bgLight, media: "(prefers-color-scheme: light)" };
  const dark = { color: BRAND_HEX.bg, media: "(prefers-color-scheme: dark)" };
  return {
    themeColor: theme === "system" ? [light, dark] : theme === "light" ? BRAND_HEX.bgLight : BRAND_HEX.bg,
    colorScheme: theme === "system" ? "light dark" : theme,
    viewportFit: "cover",
    // Android: the keyboard shrinks the layout viewport, so bottom-pinned UI rides above it.
    interactiveWidget: "resizes-content",
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang="en" data-theme={theme} className={`${manrope.variable} ${geist.variable}`}>
      <body className="antialiased">
        {children}
        <SwRegister />
      </body>
    </html>
  );
}
