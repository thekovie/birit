import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LeftRoom } from "@/components/room/left-room";
import { RoomView } from "@/components/room/room-view";
import { getEnv } from "@/env";
import { isUuid } from "@/server/auth/actor";
import { loadRoomForPage } from "@/server/rooms/page-data";

export const metadata: Metadata = { title: "Party", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function RoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const { snapshot, left } = await loadRoomForPage(id);
  if (!snapshot) return <LeftRoom roomId={id} reason={left ?? "removed"} />;
  return <RoomView initial={snapshot} appUrl={getEnv().APP_URL} />;
}
