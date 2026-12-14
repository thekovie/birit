import type { Viewport } from "next";
import { BRAND_HEX } from "@/lib/brand";

// The TV screens are always dark, whatever the theme cookie says.
export const viewport: Viewport = { themeColor: BRAND_HEX.bgStage, colorScheme: "dark" };

export default function StageLayout({ children }: { children: React.ReactNode }) {
  return <div className="stage-theme contents">{children}</div>;
}
