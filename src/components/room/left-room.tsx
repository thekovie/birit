import Link from "next/link";
import { LogoMark } from "@/components/brand/logo";
import { RecoverForm } from "@/components/join/recover-form";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type LeftReason = "removed" | "rejected" | "closed";

const COPY: Record<Exclude<LeftReason, "removed">, { title: string; body: string }> = {
  rejected: { title: "The host didn’t let you in", body: "You can try again later." },
  closed: { title: "This party has ended", body: "Salamat sa pagkanta!" },
};

/**
 * Out of the room: turned away, the party ended, or removed (or the seat is gone). Only "removed" offers recovery;
 * it fails plainly if the host really removed them.
 */
export function LeftRoom({ roomId, reason = "removed", isHost = false }: { roomId: string; reason?: LeftReason; isHost?: boolean }) {
  if (reason !== "removed") {
    const { title, body } = COPY[reason];
    return (
      <main className="mx-auto grid min-h-dvh max-w-lg content-center gap-6 px-5 py-10" data-testid={`left-${reason}`}>
        <LogoMark className="size-12" />
        <div>
          <h1 className="text-3xl">{title}</h1>
          <p className="mt-2 text-fg-muted">{body}</p>
        </div>
        {reason === "closed" ? (
          <Link href="/new" className={cn(buttonVariants({ size: "lg" }))}>
            {isHost ? "Start a new party" : "Start your own party"}
          </Link>
        ) : (
          <Link href="/" className={cn(buttonVariants({ variant: "outline" }))}>
            Back to Birit
          </Link>
        )}
      </main>
    );
  }
  return (
    <main className="mx-auto grid min-h-dvh max-w-lg content-center gap-6 px-5 py-10">
      <LogoMark className="size-12" />
      <div>
        <h1 className="text-3xl">You’re not in this party</h1>
        <p className="mt-2 text-fg-muted">The host may have removed you, or the party has ended. Have a recovery code? Enter it below.</p>
      </div>
      <RecoverForm roomId={roomId} />
      <Link href="/" className="inline-flex min-h-11 items-center justify-center rounded-md border-[1.5px] border-line-strong px-5 font-semibold hover:bg-elevated">
        Back to Birit
      </Link>
    </main>
  );
}
