import { isLatinText, OG_SIZE, renderCard, renderDefaultCard } from "@/server/og/brand-card";
import { lookupInvite } from "@/server/rooms/invite-lookup";

export const size = OG_SIZE;
export const contentType = "image/png";
export const alt = "Invitation to a Birit party";

const CACHE = "public, max-age=300";

// Party name only (no people count, no ids, no code): this image is cached by chat apps for days.
export default async function Image({ params }: { params: Promise<{ code: string }> }) {
  const lookup = await lookupInvite((await params).code);
  if (lookup.kind === "found" && lookup.invite.status === "OPEN" && isLatinText(lookup.invite.name)) {
    const { name } = lookup.invite;
    return renderCard({ eyebrow: "You’re invited to", title: name, titleSize: name.length > 16 ? 64 : 88, footer: "Join from your phone. No app to install.", cacheControl: CACHE });
  }
  return renderDefaultCard(CACHE);
}
