import type { Metadata } from "next";
import { ChatApp } from "@/components/chat/chat-app";

export const metadata: Metadata = {
  title: "chat",
  description: "chat with open models, pay per message.",
};

export default function ChatPage() {
  return <ChatApp />;
}
