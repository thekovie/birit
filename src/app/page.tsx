import Link from "next/link";
import { Wordmark } from "@/components/brand/logo";
import { CodeForm } from "@/components/landing/code-form";
import { buttonVariants } from "@/components/ui/button";
import { BRAND } from "@/lib/brand";

const STEPS = [
  { title: "Start a party", body: "Open this page on the phone you’ll host from." },
  { title: "Friends scan the QR", body: "Or type the 6-character code. No account needed." },
  { title: "Pick songs, sing", body: "Songs play on your TV. Everyone takes a turn." },
];

export default function Landing() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col gap-8 px-5 pt-[max(env(safe-area-inset-top),1.5rem)] pb-10">
      <Wordmark className="text-2xl" />
      <section className="grid gap-4">
        <h1 className="text-display leading-[0.98] font-extrabold">Your phone is the songbook.</h1>
        <p className="text-lg text-fg-muted">{BRAND.tagline.split(". ")[1]}</p>
        <div className="grid gap-3 pt-2">
          <Link href="/new" className={buttonVariants({ size: "lg" })}>
            Start a party
          </Link>
          <CodeForm />
        </div>
        <p className="text-sm text-fg-muted">No app installation needed.</p>
      </section>
      <section aria-labelledby="how-title">
        <h2 id="how-title" className="text-2xl">
          How it works
        </h2>
        <ol className="mt-3 grid divide-y divide-line">
          {STEPS.map((step, i) => (
            <li key={step.title} className="flex gap-3 py-4">
              <span aria-hidden className="tabular text-3xl leading-none text-fg-muted">
                {i + 1}
              </span>
              <span>
                <span className="block font-semibold">{step.title}</span>
                <span className="block text-sm text-fg-muted">{step.body}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
