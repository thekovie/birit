import Link from "next/link";
import { LogoMark } from "@/components/brand/logo";
import { buttonVariants } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-5 px-4 text-center">
      <LogoMark className="size-16" />
      <h1 className="text-4xl">Walang party dito</h1>
      <p className="text-fg-muted">This page or party doesn’t exist. Parties end after a day without activity, so an old link may have expired.</p>
      <Link href="/" className={buttonVariants({ variant: "primary" })}>
        Back to Birit
      </Link>
    </main>
  );
}
