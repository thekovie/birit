import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { getEnv } from "@/env";
import { SwRegister } from "@/components/sw-register";
import { BRAND, BRAND_HEX } from "@/lib/brand";
import "./globals.css";

// Self-hosted (OFL fonts, files in ./fonts): no request to Google at build or run time.
const barlow = localFont({
  src: [
    { path: "./fonts/barlow-condensed-latin-700-normal.woff2", weight: "700" },
    { path: "./fonts/barlow-condensed-latin-800-normal.woff2", weight: "800" },
  ],
  variable: "--font-barlow",
  display: "swap",
});
const hanken = localFont({
  src: [
    { path: "./fonts/hanken-grotesk-latin-400-normal.woff2", weight: "400" },
    { path: "./fonts/hanken-grotesk-latin-600-normal.woff2", weight: "600" },
  ],
  variable: "--font-hanken",
  display: "swap",
});
const led = localFont({ src: "./fonts/dotgothic16-latin-400-normal.woff2", weight: "400", variable: "--font-led", display: "swap" });

// The public address comes from the runtime environment (not available when the image is built), so pages render per request.
export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return {
    metadataBase: new URL(getEnv().APP_URL),
    title: { default: `${BRAND.name} · ${BRAND.tagline}`, template: `%s · ${BRAND.name}` },
    description: BRAND.description,
    applicationName: BRAND.name,
    appleWebApp: { capable: true, title: BRAND.name, statusBarStyle: "black-translucent" },
    formatDetection: { telephone: false },
  };
}

export const viewport: Viewport = {
  themeColor: BRAND_HEX.night,
  colorScheme: "dark",
  viewportFit: "cover",
  // Android: the keyboard shrinks the layout viewport, so bottom-pinned UI rides above it.
  interactiveWidget: "resizes-content",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${barlow.variable} ${hanken.variable} ${led.variable}`}>
      <body className="antialiased">
        {children}
        <SwRegister />
      </body>
    </html>
  );
}
