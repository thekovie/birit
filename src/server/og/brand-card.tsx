import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { MarkShapes, WORDMARK } from "@/components/brand/mark";
import { getEnv } from "@/env";
import { BRAND, BRAND_HEX as C } from "@/lib/brand";

export const OG_SIZE = { width: 1200, height: 630 };

// Satori cannot read woff2 or variable fonts, so the cards use static latin woff instances kept in assets/fonts.
const fonts = (async () => {
  const load = (file: string) => readFile(join(process.cwd(), "assets/fonts", file));
  const [manrope, geist400, geist600] = await Promise.all([load("manrope-latin-800-normal.woff"), load("geist-latin-400-normal.woff"), load("geist-latin-600-normal.woff")]);
  return [
    { name: "Manrope", data: manrope, weight: 800 as const, style: "normal" as const },
    { name: "Geist", data: geist400, weight: 400 as const, style: "normal" as const },
    { name: "Geist", data: geist600, weight: 600 as const, style: "normal" as const },
  ];
})();

/** Text the bundled latin fonts can draw; anything else (emoji, other scripts) would render as boxes, so callers fall back to the generic card. */
export const isLatinText = (s: string) => /^[ -~¡-ÿıŒœ‘’“”–—…€™]+$/.test(s);

const { size: DOT, top: DOT_TOP, lift: DOT_LIFT } = WORDMARK.dot;

// Satori has no inline-block/translate layout, so each dotless i is a flex box with the dot absolutely placed over it.
function Dotless({ fs, raised }: { fs: number; raised?: boolean }) {
  return (
    <div style={{ display: "flex", position: "relative" }}>
      ı
      <div style={{ position: "absolute", left: 0, right: 0, top: (raised ? DOT_TOP - DOT_LIFT : DOT_TOP) * fs, display: "flex", justifyContent: "center" }}>
        <div style={{ width: DOT * fs, height: DOT * fs, borderRadius: 999, background: raised ? C.primary : C.fg }} />
      </div>
    </div>
  );
}

function Brand() {
  const fs = 48;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
      <svg width={fs * 1.6} height={fs * 1.6} viewBox="0 0 48 48">
        {MarkShapes({ fg: C.fg, accent: C.primary })}
      </svg>
      <div style={{ display: "flex", fontFamily: "Manrope", fontWeight: 800, fontSize: fs * 1.6, lineHeight: 1, letterSpacing: `${WORDMARK.tracking}em`, color: C.fg }}>
        b<Dotless fs={fs * 1.6} />r<Dotless fs={fs * 1.6} raised />t
      </div>
    </div>
  );
}

type Card = { eyebrow?: string; title: string | string[]; titleSize: number; footer: string; cacheControl?: string };

/** The 1200x630 brand card: wordmark top left, big Manrope line(s), a muted line at the bottom. */
export async function renderCard({ eyebrow, title, titleSize, footer, cacheControl }: Card): Promise<ImageResponse> {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: C.bg, color: C.fg, padding: 80, fontFamily: "Geist" }}>
        <Brand />
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {eyebrow ? <div style={{ fontSize: 36, color: C.fgMuted }}>{eyebrow}</div> : null}
          <div style={{ fontFamily: "Manrope", fontWeight: 800, fontSize: titleSize, lineHeight: 1.1, letterSpacing: "-0.02em", wordBreak: "break-word", display: "flex", flexDirection: "column" }}>
            {(Array.isArray(title) ? title : [title]).map((line) => (
              <div key={line}>{line}</div>
            ))}
          </div>
        </div>
        <div style={{ fontSize: 30, color: C.fgMuted }}>{footer}</div>
      </div>
    ),
    { ...OG_SIZE, fonts: await fonts, ...(cacheControl ? { headers: { "Cache-Control": cacheControl } } : {}) },
  );
}

/** Tagline card with the site host; the root image and every invite that must not name its party. */
export const renderDefaultCard = (cacheControl?: string) => renderCard({ title: BRAND.tagline.split(/(?<=\.) /), titleSize: 60, footer: new URL(getEnv().APP_URL).host, cacheControl });
