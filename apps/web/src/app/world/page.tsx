import type { Metadata } from "next";
import { RookeryWorld } from "@/components/world/rookery";

export const metadata: Metadata = {
  title: "rookery · living model network",
  description:
    "rookery is a cinematic 3D visualization of the real mindit network: model families as islands, model versions and sandbox agents as settlements, lineage and activity as living connections.",
};

export default function WorldPage() {
  return <RookeryWorld />;
}
