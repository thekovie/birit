import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getEnv } from "@/env";
import { isUuid } from "@/server/auth/actor";
import { StageApp } from "./stage-app";

export const metadata: Metadata = { title: "Stage", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function StagePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  return <StageApp roomId={id} appUrl={getEnv().APP_URL} />;
}
