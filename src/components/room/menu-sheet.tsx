"use client";

import { Menu, X } from "lucide-react";
import { useState } from "react";
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import type { StageLink } from "@/lib/playback";
import { useStoredRecoveryCode } from "@/lib/recovery";
import { RecoveryCodeField } from "./recovery-card";

export function MenuSheet({ roomId, name, role, stage, onStage }: { roomId: string; name: string; role: string; stage?: StageLink; onStage?: () => void }) {
  const [open, setOpen] = useState(false);
  const code = useStoredRecoveryCode(roomId);
  const linked = stage === "connected" || stage === "paired";
  return (
    <>
      <button type="button" aria-label="Menu" onClick={() => setOpen(true)} className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-ink/10">
        <Menu className="size-6" aria-hidden />
      </button>
      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerContent>
          <div className="flex items-start justify-between gap-3">
            <div>
              <DrawerTitle className="text-2xl">Menu</DrawerTitle>
              <DrawerDescription className="mt-0.5 text-sm text-ink-soft">
                You are {name} ({role === "HOST" ? "host" : "guest"}).
              </DrawerDescription>
            </div>
            <DrawerClose aria-label="Close" className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-ink/10">
              <X className="size-5" aria-hidden />
            </DrawerClose>
          </div>
          {role === "HOST" && onStage ? (
            <div className="mt-4 flex items-center justify-between gap-3">
              <p className="font-semibold">Stage: {linked ? "Connected" : "Not connected"}</p>
              <Button
                variant="outline"
                onClick={() => {
                  setOpen(false);
                  onStage();
                }}
              >
                {linked ? "Replace stage" : "Connect a stage"}
              </Button>
            </div>
          ) : null}
          <h3 className="mt-4 text-lg">Your recovery code</h3>
          <p className="mb-2 text-sm text-ink-soft">Lost this phone or cleared its data? Enter this code on the invite page to get your seat back.</p>
          {code ? <RecoveryCodeField code={code} /> : <p className="text-sm text-ink-soft">This phone doesn’t have your code saved. If you wrote it down, that code still works.</p>}
        </DrawerContent>
      </Drawer>
    </>
  );
}
