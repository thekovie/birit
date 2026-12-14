import type { Viewport } from "next";
import { BRAND_HEX } from "@/lib/brand";

export const viewport: Viewport = { themeColor: BRAND_HEX.bgStage, colorScheme: "dark" };

export { default } from "../stage/layout";
