import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { LogoMark } from "@/components/brand/logo";
import { JoinForm } from "@/components/join/join-form";
import { RecoverForm } from "@/components/join/recover-form";
import { BRAND } from "@/lib/brand";
import { normalizeCode } from "@/lib/join-code";
import { resolveActor } from "@/server/auth/actor";
import { credentialCookieName } from "@/server/auth/credentials";
import { getDb } from "@/server/db/client";
import { lookupInvite } from "@/server/rooms/invite-lookup";

type Props = { params: Promise<{ code: string }> };

// generateMetadata and the page share one lookup per request (cached), so the miss limiter counts it once.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { code } = await params;
  const lookup = await lookupInvite(code);
  const open = lookup.kind === "found" && lookup.invite.status === "OPEN";
  const title = open ? `Join ${lookup.invite.name}` : "Join a party";
  const description = open ? "You’re invited to a Birit party. Join from your phone and add your songs. No app to install." : BRAND.description;
  // openGraph is replaced, not merged, with the root one, so it is restated in full. Never the room id or people count.
  return {
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: { title: `${title} · ${BRAND.name}`, description, url: `/i/${normalizeCode(code)}`, siteName: BRAND.name, locale: BRAND.locale, type: "website" },
    twitter: { card: "summary_large_image", title: `${title} · ${BRAND.name}`, description },
  };
}

function Notice({ title, body }: { title: string; body: string }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-5 text-center">
      <h1 className="text-3xl">{title}</h1>
      <p className="text-fg-muted">{body}</p>
      <Link href="/" className="text-center text-sm font-semibold underline-offset-4 hover:underline">
        Back to Birit
      </Link>
    </main>
  );
}

export default async function JoinPage({ params }: Props) {
  const { code: raw } = await params;
  const lookup = await lookupInvite(raw);
  if (lookup.kind === "limited") return <Notice title="Too many wrong codes" body="Wait a while, then ask the host to show the QR code or send the link again." />;
  if (lookup.kind === "missing") notFound();
  const { invite } = lookup;

  // Already in this party on this phone: go straight in.
  const token = (await cookies()).get(credentialCookieName(invite.roomId))?.value;
  if (await resolveActor(getDb(), invite.roomId, token)) redirect(`/p/${invite.roomId}`);
  if (invite.status === "CLOSED") return <Notice title="This party has ended" body="Ask the host to start a new one." />;

  const locked = invite.status === "LOCKED";
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-6 px-5 pt-[max(env(safe-area-inset-top),2rem)] pb-10">
      <LogoMark className="size-12 self-start" title="Birit" />
      <div>
        <p className="text-fg-muted">You’re invited to</p>
        <h1 className="text-title break-words">{invite.name}</h1>
        <p className="mt-1 tabular text-fg-muted">{invite.people === 1 ? "1 person here" : `${invite.people} people here`}</p>
      </div>
      {locked ? (
        <p role="status" className="rounded-md bg-surface px-4 py-3 text-sm">
          The host has locked this party for now. Ask them to open it, then try again.
        </p>
      ) : null}
      <JoinForm roomId={invite.roomId} code={normalizeCode(raw)} disabled={locked} />
      <details className="group border-t border-line pt-3">
        <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-center gap-x-1 text-center text-fg-muted [&::-webkit-details-marker]:hidden">
          <span>Already joined before?</span> <span className="whitespace-nowrap font-semibold text-fg underline underline-offset-4">Recover your session</span>
        </summary>
        <div className="grid gap-3 pt-3">
          <p className="text-sm text-fg-muted">Enter the recovery code you saved when you joined.</p>
          <RecoverForm roomId={invite.roomId} />
        </div>
      </details>
    </main>
  );
}
