import type { SnapshotPerson } from "@/lib/snapshot";
import { cn } from "@/lib/utils";

/** Everyone in the party with a live dot, for guests. The host manages people on the Guests tab. */
export function PeopleList({ people, meId }: { people: SnapshotPerson[]; meId: string }) {
  return (
    <section aria-labelledby="people-title">
      <h2 id="people-title" className="text-xl">
        People
      </h2>
      <ul className="mt-2 grid gap-2">
        {people.map((p) => (
          <li key={p.id} className="flex min-h-14 items-center gap-3 border-b border-line py-2">
            <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", p.connected ? "bg-ok" : "bg-line-strong")} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">
                {p.name}
                {p.id === meId ? <span className="font-normal text-fg-muted"> (you)</span> : null}
              </span>
              <span className="block text-sm text-fg-muted">
                {p.role === "HOST" ? "Host" : p.approval === "PENDING" ? "Waiting to be let in" : p.connected ? "Here now" : p.hasPhone ? "Away" : "No phone"}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
