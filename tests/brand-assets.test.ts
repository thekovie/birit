import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkShapes } from "@/components/brand/mark";
import { BRAND_HEX as C } from "@/lib/brand";

const NS = "http://www.w3.org/2000/svg";
const svg = (...children: ReactNode[]) => renderToStaticMarkup(h("svg", { xmlns: NS, viewBox: "0 0 48 48" }, ...children)) + "\n";
const mark = (fg: string, accent: string) => h(MarkShapes, { fg, accent });

const tile = (bg: string, fg: string, accent: string) => svg(h("rect", { width: 48, height: 48, rx: 10, fill: bg }), mark(fg, accent));
const files: Record<string, string> = {
  "src/app/icon.svg": tile(C.bg, C.fg, C.primary),
  "assets/brand/mark.svg": svg(mark(C.fg, C.primary)),
  "assets/brand/mark-light.svg": svg(mark(C.bg, C.primaryLight)),
  "assets/brand/mark-mono.svg": svg(mark("currentColor", "currentColor")),
};

describe("brand assets", () => {
  for (const [file, content] of Object.entries(files)) {
    it(`${file} matches the shared mark geometry`, () => {
      const full = path.join(process.cwd(), file);
      if (process.env.UPDATE_BRAND) writeFileSync(full, content);
      expect(readFileSync(full, "utf8")).toBe(content);
    });
  }
});
