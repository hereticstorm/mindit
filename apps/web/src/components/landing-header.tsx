"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Github, Sparkles } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const SECTION_LINKS = [
  { id: "modes", label: "modes" },
  { id: "features", label: "features" },
  { id: "how", label: "how it works" },
  { id: "compare", label: "why" },
] as const;

/**
 * Landing header: same layout as before, plus a scroll progress hairline,
 * scroll-spy active section and sliding hover underlines.
 */
export function LandingHeader({ githubUrl }: { githubUrl: string }) {
  const [active, setActive] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const doc = document.documentElement;
      const max = doc.scrollHeight - window.innerHeight;
      setProgress(max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0);
      setScrolled(window.scrollY > 8);
      let current: string | null = null;
      for (const link of SECTION_LINKS) {
        const element = document.getElementById(link.id);
        if (element && element.getBoundingClientRect().top <= window.innerHeight * 0.38) {
          current = link.id;
        }
      }
      setActive(current);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <header
      className={cn(
        "sticky top-0 z-40 border-b border-white/[0.06] backdrop-blur-xl transition-colors duration-300",
        scrolled ? "bg-background/85" : "bg-background/70",
      )}
    >
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-6 px-6">
        <Link href="/" className="group flex items-center gap-2 text-lg font-semibold tracking-tight">
          <span className="flex size-7 items-center justify-center rounded-lg border border-brand/25 bg-brand/10 transition-colors group-hover:border-brand/50">
            <Sparkles className="size-3.5 text-brand transition-transform duration-500 group-hover:rotate-12 group-hover:scale-110" />
          </span>
          mindit<span className="text-brand">.</span>
        </Link>
        <nav
          aria-label="landing sections"
          className="hidden items-center gap-6 text-[13px] text-muted-foreground lg:flex"
        >
          <Link href="/world" className="group relative text-brand-soft transition-colors hover:text-foreground">
            rookery
            <span className="absolute -bottom-1.5 left-0 h-px w-full origin-left scale-x-0 bg-brand transition-transform duration-300 group-hover:scale-x-100" />
          </Link>
          <Link href="/network" className="group relative transition-colors hover:text-foreground">
            network
            <span className="absolute -bottom-1.5 left-0 h-px w-full origin-left scale-x-0 bg-brand transition-transform duration-300 group-hover:scale-x-100" />
          </Link>
          {SECTION_LINKS.map((link) => (
            <a
              key={link.id}
              href={`#${link.id}`}
              aria-current={active === link.id ? "true" : undefined}
              className={cn(
                "group relative transition-colors hover:text-foreground",
                active === link.id && "text-foreground",
              )}
            >
              {link.label}
              <span
                className={cn(
                  "absolute -bottom-1.5 left-0 h-px w-full origin-left bg-brand transition-transform duration-300 group-hover:scale-x-100",
                  active === link.id ? "scale-x-100" : "scale-x-0",
                )}
              />
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1.5">
          <a
            href={githubUrl}
            className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "hidden sm:inline-flex")}
          >
            <Github /> github
          </a>
          <Link href="/chat" className={cn(buttonVariants({ size: "sm", variant: "brand" }), "group")}>
            start chatting
            <ArrowRight className="transition-transform duration-200 group-hover:translate-x-0.5" />
          </Link>
        </div>
      </div>
      <div aria-hidden className="absolute inset-x-0 bottom-0 h-px overflow-hidden">
        <div
          className="h-full origin-left bg-gradient-to-r from-brand via-brand-soft to-mint"
          style={{ transform: `scaleX(${progress})` }}
        />
      </div>
    </header>
  );
}
