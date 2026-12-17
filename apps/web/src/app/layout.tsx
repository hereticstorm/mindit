import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.MINDIT_APP_URL ?? "http://localhost:3000"),
  title: {
    default: "mindit - pay per use ai",
    template: "%s - mindit",
  },
  description:
    "your own chatgpt + image generator, powered by open models. users pay cents per use in USDC on solana. fork it, deploy it, earn from it.",
  openGraph: {
    title: "mindit",
    description: "your own chatgpt + image generator, paid per use in USDC on solana.",
    url: "/",
    siteName: "mindit",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "mindit",
    description: "your own chatgpt + image generator, paid per use in USDC on solana.",
  },
};

export const viewport: Viewport = {
  themeColor: "#09090b",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-dvh bg-background font-sans text-foreground antialiased">
        {children}
      </body>
    </html>
  );
}
