import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ContributionCard } from "@/components/admin/contribution-card";
import { HiddenRow } from "@/components/admin/hidden-row";
import { SignInForm } from "@/components/admin/sign-in-form";
import { SignOutButton } from "@/components/admin/sign-out-button";
import { LogoMark } from "@/components/brand/logo";
import { ToastProvider } from "@/components/ui/toast";
import { hiddenVersions, pendingContributions } from "@/server/admin/lists";
import { adminEnabled, adminState } from "@/server/admin/session";
import { getDb } from "@/server/db/client";

export const metadata: Metadata = { title: "Admin", robots: { index: false, follow: false } };

function Section({ id, title, count, children }: { id: string; title: string; count: number; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid gap-3">
      <h2 id={id} className="text-sm font-semibold tracking-wide text-jeepney uppercase">
        {title} ({count})
      </h2>
      {count === 0 ? <p className="text-ink-soft">Nothing waiting.</p> : <ul className="grid gap-3">{children}</ul>}
    </section>
  );
}

export default async function AdminPage() {
  if (!adminEnabled()) notFound();
  const state = await adminState();
  const db = getDb();
  const [pending, hidden] = state === "in" ? await Promise.all([pendingContributions(db), hiddenVersions(db)]) : [];

  return (
    <ToastProvider>
      <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-6 px-5 pt-[max(env(safe-area-inset-top),0.5rem)] pb-24">
        <header className="flex min-h-11 items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <LogoMark className="size-8" />
            <h1 className="text-3xl">Birit admin</h1>
          </div>
          {pending ? <SignOutButton /> : null}
        </header>
        {pending && hidden ? (
          <>
            <Section id="pending-title" title="Song suggestions" count={pending.total}>
              {pending.items.map((item) => (
                <ContributionCard key={item.id} item={item} />
              ))}
            </Section>
            <Section id="hidden-title" title="Hidden after playback errors" count={hidden.length}>
              {hidden.map((item) => (
                <HiddenRow key={item.id} item={item} />
              ))}
            </Section>
          </>
        ) : (
          <SignInForm notice={state === "expired" ? "Your session ended. Sign in again." : undefined} />
        )}
      </main>
    </ToastProvider>
  );
}
