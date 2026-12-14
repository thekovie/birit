import { OG_SIZE, renderDefaultCard } from "@/server/og/brand-card";

export const alt = "Birit: your phone is the songbook, your TV is the karaoke machine.";
export const size = OG_SIZE;
export const contentType = "image/png";
// The host comes from the runtime APP_URL, which does not exist at build time.
export const dynamic = "force-dynamic";

export default function Image() {
  return renderDefaultCard();
}
