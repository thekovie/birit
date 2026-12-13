"use client";

import { Check, Copy, RefreshCw, UserPlus, X } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { BRAND_HEX } from "@/lib/brand";
import { inviteUrl } from "@/lib/invite";

/** Invite: a QR for the people in the room, a link for the group chat, a short code to read out. Host can rotate it. */
export function InviteSheet({ appUrl, code, partyName, people, onRegenerate, label }: { appUrl: string; code: string; partyName: string; people: number; onRegenerate: () => Promise<void>; label?: string }) {
  const [open, setOpen] = useState(false);
  const [qr, setQr] = useState<string | null>(null);
  const [status, setStatus] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const url = inviteUrl(appUrl, code);

  useEffect(() => {
    if (!open) return; // Only draw the QR once the sheet is opened.
    let alive = true;
    QRCode.toDataURL(url, { margin: 1, width: 560, errorCorrectionLevel: "M", color: { dark: BRAND_HEX.night, light: "#ffffff" } })
      .then((data) => alive && setQr(data))
      .catch(() => alive && setQr(null));
    return () => {
      alive = false;
    };
  }, [url, open]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setStatus("Link copied. Paste it in your group chat.");
    } catch {
      setStatus(`Couldn’t copy. The link is ${url}`);
    }
  }

  async function regenerate() {
    setBusy(true);
    try {
      await onRegenerate();
      setStatus("New code made. The old link and code no longer work. Everyone already here stays in.");
      setConfirming(false);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Couldn’t make a new code. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {label ? (
        <Button variant="outline" onClick={() => setOpen(true)}>
          <UserPlus className="size-4" aria-hidden />
          {label}
        </Button>
      ) : (
        <Button variant="outline" size="md" onClick={() => setOpen(true)} aria-label="Invite" className="max-[359px]:size-11 max-[359px]:px-0">
          <UserPlus className="size-4" aria-hidden />
          <span className="max-[359px]:sr-only">Invite</span>
        </Button>
      )}
      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerContent>
          <div className="flex items-start justify-between gap-3">
            <div>
              <DrawerTitle className="text-2xl">Invite people</DrawerTitle>
              <DrawerDescription className="mt-0.5 text-sm text-ink-soft">{people <= 1 ? `Friends scan this to join ${partyName}.` : `${people} people are in ${partyName}.`}</DrawerDescription>
            </div>
            <DrawerClose aria-label="Close" className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-ink/10">
              <X className="size-5" aria-hidden />
            </DrawerClose>
          </div>
          <div className="mx-auto mt-4 aspect-square w-full max-w-64 rounded-2xl bg-white p-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- a generated data URL, not an optimisable asset */}
            {qr ? <img src={qr} alt={`QR code to join this party (code ${code})`} className="size-full" /> : <div className="size-full animate-pulse rounded-lg bg-raise" aria-hidden />}
          </div>
          <div className="mt-4 text-center">
            <p className="text-sm text-ink-soft">Or go to <span className="font-semibold text-ink">{new URL(appUrl).host}</span> and enter this code</p>
            <p className="led mt-1 text-4xl tracking-[0.25em] text-jeepney">
              <span aria-hidden>{code}</span>
              <span className="sr-only">Code {code.split("").join(" ")}</span>
            </p>
          </div>
          <div className="mt-5 grid gap-2">
            <Button onClick={copy}>
              {status.startsWith("Link copied") ? <Check className="size-5" aria-hidden /> : <Copy className="size-5" aria-hidden />}
              Copy link
            </Button>
            {confirming ? (
              <div role="group" aria-label="Make a new code?" className="mt-2 grid gap-2 rounded-lg border border-rule p-3">
                <p className="text-sm">The QR, link and code you already shared will stop working. Everyone already here stays in.</p>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="ghost" onClick={() => setConfirming(false)} disabled={busy}>
                    Keep this code
                  </Button>
                  <Button variant="danger" onClick={regenerate} disabled={busy}>
                    {busy ? "Making…" : "Make a new code"}
                  </Button>
                </div>
              </div>
            ) : (
              <Button variant="ghost" className="mt-2 w-fit justify-self-center text-sm" onClick={() => setConfirming(true)} aria-expanded={false}>
                <RefreshCw className="size-4" aria-hidden />
                Make a new code
              </Button>
            )}
            <p role="status" className="min-h-5 text-center text-sm text-ink-soft">
              {status}
            </p>
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
