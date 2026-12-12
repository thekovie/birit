import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { CreateForm } from "@/components/landing/create-form";
import { getEnv } from "@/env";

export const metadata: Metadata = { title: "Start a party" };

export default function NewParty() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col gap-6 px-5 pt-[max(env(safe-area-inset-top),0.5rem)] pb-10">
      <Link href="/" className="-ml-2 inline-flex min-h-11 w-fit items-center gap-1 rounded-full px-2 font-semibold underline-offset-4 hover:underline">
        <ChevronLeft className="size-5" aria-hidden />
        Back
      </Link>
      <div>
        <h1 className="text-4xl">Start a party</h1>
        <p className="mt-1 text-ink-soft">You’re the host. You’ll get a QR code to share.</p>
      </div>
      <CreateForm siteKey={getEnv().TURNSTILE_SITE_KEY || undefined} />
    </main>
  );
}
