import type { Metadata } from "next";
import { StagePoc } from "./stage-poc";

export const metadata: Metadata = { title: "Stage test", robots: { index: false, follow: false } };

export default function StagePocPage() {
  return <StagePoc />;
}
