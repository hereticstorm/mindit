import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { RouteProgress } from "@/components/route-progress";
import { ToastProvider } from "@/components/ui/toast";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.MINDIT_APP_URL ?? "http://localhost:3000"),
  title: {
    default: "mindit - pay per use ai",
    template: "%s - mindit",
  },
  description:
    "chat, draw, speak, research. open models, cents per use in USDC on solana. fork it, deploy it, keep the margin.",
  keywords: ["ai chat", "solana", "usdc", "open source", "self-hosted", "llm"],
  openGraph: {
    title: "mindit",
    description: "chat, draw, speak, research. open models, cents per use in USDC on solana.",
    url: "/",
    siteName: "mindit",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "mindit",
    description: "chat, draw, speak, research. open models, cents per use in USDC on solana.",
  },
};

export const viewport: Viewport = {
  themeColor: "#08080a",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`dark ${GeistSans.variable} ${GeistMono.variable}`}
      suppressHydrationWarning
    >
      <body className="min-h-dvh bg-background font-sans text-foreground antialiased">
        <ToastProvider>
          <RouteProgress />
          {children}
        </ToastProvider>
      </body>
    </html>
  );
}
