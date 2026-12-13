"use client";

import { ExternalLink, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { errorText } from "@/components/ui/toast";
import type { Mutate } from "@/hooks/use-room";
import { PAIRING_MINUTES, type StageLink } from "@/lib/playback";

// Counted from when the code arrived, so a wrong phone clock can't skew it.
const CODE_LIFETIME_S = PAIRING_MINUTES * 60;

interface Pairing {
  code: string;
  at: number;
}

export function ConnectStageSheet({ open, onOpenChange, host, link, mutate }: { open: boolean; onOpenChange: (open: boolean) => void; host: string; link: StageLink; mutate: Mutate }) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent aria-describedby="connect-help">
        <Body host={host} link={link} mutate={mutate} onClose={() => onOpenChange(false)} />
      </DrawerContent>
    </Drawer>
  );
}

function Body({ host, link, mutate, onClose }: { host: string; link: StageLink; mutate: Mutate; onClose: () => void }) {
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [linkAtOpen] = useState(link);

  const fetchCode = useCallback(async () => {
    try {
      const { code } = await mutate<{ code: string }>("/stage/pairing");
      setError(null);
      setPairing({ code, at: Date.now() });
      setNow(Date.now());
    } catch (e) {
      setError(errorText(e));
    }
  }, [mutate]);

  useEffect(() => {
    const first = setTimeout(() => void fetchCode(), 0);
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [fetchCode]);

  useEffect(() => {
    if (link !== linkAtOpen && (link === "paired" || link === "connected")) onClose();
  }, [link, linkAtOpen, onClose]);

  const left = pairing ? Math.max(0, CODE_LIFETIME_S - Math.round((now - pairing.at) / 1000)) : 0;
  const live = pairing !== null && left > 0;

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <DrawerTitle className="text-2xl">Connect a stage</DrawerTitle>
        <DrawerClose aria-label="Close" className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-ink/10">
          <X className="size-5" aria-hidden />
        </DrawerClose>
      </div>
      <DrawerDescription id="connect-help" className="mt-0.5 text-sm text-ink-soft">
        Connect your TV, laptop, or projector to this party.
      </DrawerDescription>
      <Button size="lg" className="mt-4 w-full" disabled={!live} onClick={() => pairing && window.open(`/stage#${pairing.code}`, "_blank")}>
        <ExternalLink className="size-5" aria-hidden />
        Open stage on this device
      </Button>
      <p className="mt-4 text-center text-sm text-ink-soft">
        Or visit <span className="font-semibold text-ink">{host}/stage</span> and enter
      </p>
      <p className="led mt-1 text-center text-4xl tracking-[0.25em] text-jeepney" data-testid="pairing-code">
        {live ? (
          <>
            <span aria-hidden>{`${pairing.code.slice(0, 3)} ${pairing.code.slice(3)}`}</span>
            <span className="sr-only">Code {pairing.code.split("").join(" ")}</span>
          </>
        ) : (
          <span aria-hidden>– – –</span>
        )}
      </p>
      <p role="status" className="mt-2 text-center text-sm text-ink-soft">
        {error ?? (!pairing ? "Making a code…" : live ? `Waiting for the stage… (${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")})` : "This code expired.")}
      </p>
      <Button variant="ghost" className="mx-auto mt-2 flex" onClick={() => void fetchCode()}>
        <RefreshCw className="size-4" aria-hidden />
        New code
      </Button>
    </>
  );
}
