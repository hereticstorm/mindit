import type { Metadata } from "next";
import { Workspace } from "@/components/workspace/workspace";

export const metadata: Metadata = {
  title: "chat",
  description: "chat, images, audio and research with open models. pay per use in USDC.",
};

export default function ChatPage() {
  return <Workspace />;
}
