import Link from "next/link";
import { RecoverForm } from "@/components/join/recover-form";

/** Shown when the host removed this person, or their seat is gone. Recovery stays on offer; it fails plainly if they were removed. */
export function LeftRoom({ roomId }: { roomId: string }) {
  return (
    <main className="mx-auto grid min-h-dvh max-w-lg content-center gap-6 px-5 py-10">
      <div>
        <h1 className="text-3xl">You’re not in this party</h1>
        <p className="mt-2 text-ink-soft">The host may have removed you, or the party has ended. Have a recovery code? Enter it below.</p>
      </div>
      <RecoverForm roomId={roomId} />
      <Link href="/" className="inline-flex min-h-11 items-center justify-center rounded-full border-[1.5px] border-input px-5 font-semibold hover:bg-raise">
        Back to Birit
      </Link>
    </main>
  );
}
