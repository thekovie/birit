"use client";

import QRCode from "qrcode";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { LogoMark } from "@/components/brand/logo";
import { BRAND_HEX } from "@/lib/brand";
import { inviteUrl } from "@/lib/invite";
import type { StageSnapshot } from "@/lib/snapshot";

const MIN_NAME_SCALE = 0.5;
const NAME_SCALE_STEP = 0.92;

/** The singer's name: as big as the screen allows on two lines, shrinking to half size, then cut with an ellipsis. */
export function FitName({ name }: { name: string }) {
  const el = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const node = el.current;
    if (!node) return;
    const fit = () => {
      let scale = 1;
      node.style.fontSize = "";
      while (scale > MIN_NAME_SCALE && (node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1)) {
        scale *= NAME_SCALE_STEP;
        node.style.fontSize = `calc(var(--text-stage-name) * ${scale.toFixed(3)})`;
      }
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [name]);
  return (
    <p ref={el} data-testid="stage-name" className="line-clamp-2 max-w-full text-center font-display text-stage-name leading-[1.02] font-extrabold uppercase wrap-anywhere">
      {name}
    </p>
  );
}

/** A QR as an SVG (sharp on a TV at any distance) from the invite link. */
export function QrImage({ url, label, size = "45vh" }: { url: string; label: string; size?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: BRAND_HEX.night, light: "#ffffff" } })
      .then((svg) => alive && setSrc(`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`))
      .catch(() => alive && setSrc(null));
    return () => {
      alive = false;
    };
  }, [url]);
  return (
    <div
      role="img"
      aria-label={label}
      data-testid="stage-qr"
      className="aspect-square rounded-[2vh] bg-white bg-contain bg-center bg-no-repeat"
      style={{ height: size, backgroundImage: src ? `url("${src}")` : undefined }}
    />
  );
}

function Brand({ name }: { name: string }) {
  return (
    <div className="flex items-center gap-[1.5vh]">
      <LogoMark className="size-[6vh]" />
      <span className="font-display text-stage-title leading-none font-bold">{name}</span>
    </div>
  );
}

const joinLabel = (appUrl: string, code: string) => `${new URL(appUrl).host}/i/${code}`;

/** Idle and break: the QR and room code, with a different heading. */
export function QrScreen({ snapshot, appUrl, heading, above, line }: { snapshot: StageSnapshot; appUrl: string; heading: string; above?: string; line: string }) {
  const { room, connected } = snapshot;
  return (
    <div className="flex size-full flex-col items-center justify-between px-[4vh] py-[3vh]">
      <Brand name={room.name} />
      <div className="flex flex-col items-center gap-[2vh]">
        <h1 className="text-center text-stage-hero leading-none">{heading}</h1>
        {above ? <p className="text-stage-title font-semibold">{above}</p> : null}
        {/* The break screen adds a line above the QR, so the QR gives up that height to stay inside 720p–4K screens. */}
        <QrImage url={inviteUrl(appUrl, room.code)} label={`QR code to join this party (code ${room.code})`} size={above ? "38vh" : "45vh"} />
        <p className="text-stage-title font-semibold">{line}</p>
        <p className="flex items-baseline gap-[2vh] text-stage-bar">
          <span>{joinLabel(appUrl, room.code)}</span>
          <span className="text-ink-soft">Room code</span>
          <span className="led text-jeepney">{room.code}</span>
        </p>
      </div>
      <p className="self-start text-stage-bar text-ink-soft">{connected} here</p>
    </div>
  );
}

export function TransitionScreen({ snapshot, countdown }: { snapshot: StageSnapshot; countdown: number | null }) {
  const { current, next } = snapshot;
  return (
    <div className="flex size-full flex-col items-center justify-between px-[4vh] py-[3vh]">
      <div className="flex w-full items-center justify-between">
        <LogoMark className="size-[6vh]" />
        <p className="text-stage-bar-lg font-semibold tracking-wide text-jeepney">UP NEXT</p>
      </div>
      <div className="flex min-h-0 w-full flex-col items-center gap-[2vh]">
        <FitName name={current?.performerName ?? ""} />
        <p className="line-clamp-2 max-w-full text-center text-stage-title wrap-anywhere text-ink-soft">{current?.title ?? "YouTube video"}</p>
        <p className="led text-stage-count leading-none text-jeepney" aria-hidden>
          {countdown ?? ""}
        </p>
        <p className="text-stage-bar">Get your microphone ready!</p>
      </div>
      <p className="min-h-[1lh] self-start text-stage-bar text-ink-soft">{next && current ? `Next after ${current.performerName}: ${next.performerName}` : ""}</p>
    </div>
  );
}

export function ErrorCard({ name }: { name: string }) {
  return (
    <div className="flex size-full flex-col items-center justify-center gap-[3vh] px-[4vh] text-center">
      <h1 className="text-stage-hero leading-tight text-warn">THIS VIDEO COULDN’T PLAY</h1>
      <p className="text-stage-title">Preparing the next song…</p>
      <p className="text-stage-bar text-ink-soft">{name} has been notified.</p>
    </div>
  );
}

export function Notice({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="flex size-full flex-col items-center justify-center gap-[3vh] px-[4vh] text-center">
      <LogoMark className="size-[12vh]" />
      <h1 className="text-stage-hero leading-tight">{title}</h1>
      <p className="text-stage-title text-ink-soft">{body}</p>
      {action}
    </div>
  );
}
