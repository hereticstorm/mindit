import type { Metadata } from "next";
import { NetworkLab } from "@/components/network/network-lab";

export const metadata: Metadata = {
  title: "network",
  description:
    "the living model network: knowledge collections, versioned datasets, tiny-model experiments, content-addressed artifacts, lineage and verifiable commitments.",
};

export default function NetworkPage() {
  return <NetworkLab />;
}
