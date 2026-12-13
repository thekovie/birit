import type { Metadata } from "next";
import { PairForm } from "./pair-form";

export const metadata: Metadata = { title: "Connect a stage", robots: { index: false, follow: false } };

export default function StagePairPage() {
  return <PairForm />;
}
