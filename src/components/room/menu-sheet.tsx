"use client";

import { ChevronRight, Menu, X } from "lucide-react";
import { useState } from "react";
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import { Confirm } from "@/components/ui/confirm";
import { errorText } from "@/components/ui/toast";
import type { Mutate } from "@/hooks/use-room";
import type { StageLink } from "@/lib/playback";
import { useStoredRecoveryCode } from "@/lib/recovery";
import { RecoveryCodeField } from "./recovery-card";
import { ThemeControl } from "./theme-control";

type HostMenu = { stage?: StageLink; onStage: () => void; onSettings: () => void; mutate: Mutate };

/** Who you are and your recovery code; for the host also the stage, party settings and ending the party. */
export function MenuSheet({ roomId, name, role, host }: { roomId: string; name: string; role: string; host?: HostMenu }) {
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState<"disconnect" | "end" | null>(null);
  const [busy, setBusy] = useState(false);
  const code = useStoredRecoveryCode(roomId);
  const linked = host?.stage === "connected" || host?.stage === "paired";
  const isHost = role === "HOST";

  async function run(path: string) {
    if (!host) return;
    setBusy(true);
    setError(null);
    try {
      await host.mutate(path);
      setConfirming(null);
    } catch (failure) {
      // The toast region sits outside the modal drawer, where screen readers can't reach it.
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }
  const leaveFor = (next: () => void) => () => {
    setOpen(false);
    next();
  };
  return (
    <>
      <button type="button" aria-label="Menu" onClick={() => setOpen(true)} className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-fg/10">
        <Menu className="size-6" aria-hidden />
      </button>
      <Drawer
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          setConfirming(null);
          setError(null);
        }}
      >
        <DrawerContent>
          <div className="flex items-start justify-between gap-3">
            <div>
              <DrawerTitle className="text-2xl">Menu</DrawerTitle>
              <DrawerDescription className="mt-0.5 text-sm text-fg-muted">
                You are {name} ({role === "HOST" ? "host" : "guest"}).
              </DrawerDescription>
            </div>
            <DrawerClose aria-label="Close" className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-fg/10">
              <X className="size-5" aria-hidden />
            </DrawerClose>
          </div>
          {host ? (
            <>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                <p className="font-semibold">Stage: {linked ? "Connected" : "Not connected"}</p>
                <span className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={leaveFor(host.onStage)}>
                    {linked ? "Replace" : "Connect a stage"}
                  </Button>
                  {linked ? (
                    <Button variant="ghost" aria-expanded={confirming === "disconnect"} onClick={() => setConfirming(confirming === "disconnect" ? null : "disconnect")}>
                      Disconnect
                    </Button>
                  ) : null}
                </span>
              </div>
              {confirming === "disconnect" && linked ? (
                <Confirm label="Disconnect the stage?" body="The TV stops playing. You can connect it again with a new code." action="Disconnect" busy={busy} onKeep={() => setConfirming(null)} onConfirm={() => void run("/stage/disconnect")} />
              ) : null}
              <button type="button" onClick={leaveFor(host.onSettings)} className="mt-4 flex min-h-12 w-full cursor-pointer items-center justify-between rounded-md border-[1.5px] border-line-strong bg-surface px-4 font-semibold hover:bg-elevated">
                Party settings
                <ChevronRight className="size-5 text-fg-muted" aria-hidden />
              </button>
            </>
          ) : null}
          <h3 className="mt-4 text-lg">{isHost ? "Host recovery code — keep it private" : "Your recovery code"}</h3>
          <p className="mb-2 text-sm text-fg-muted">Lost this phone or cleared its data? Enter this code on the invite page to get your seat back.</p>
          {code ? <RecoveryCodeField code={code} /> : <p className="text-sm text-fg-muted">This phone doesn’t have your code saved. If you wrote it down, that code still works.</p>}
          <ThemeControl />
          {host ? (
            <div className="mt-6 grid gap-2 border-t border-line pt-4">
              {confirming === "end" ? (
                <Confirm
                  label="End the party?"
                  body="Everyone’s phone and the TV show that the party has ended. This can’t be undone."
                  action="End party"
                  busy={busy}
                  onKeep={() => setConfirming(null)}
                  onConfirm={() => void run("/close")}
                />
              ) : (
                <Button variant="danger" onClick={() => setConfirming("end")}>
                  End party
                </Button>
              )}
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="mt-3 text-bad">
              {error}
            </p>
          ) : null}
        </DrawerContent>
      </Drawer>
    </>
  );
}
