import Link from "next/link";
import {
  ArrowRight,
  Check,
  CircleDollarSign,
  Cpu,
  Github,
  Image as ImageIcon,
  Receipt,
  Server,
  Sparkles,
  Wallet,
  Zap,
} from "lucide-react";
import { ModesShowcase } from "@/components/modes-showcase";
import { Reveal } from "@/components/reveal";
import { TerminalDemo } from "@/components/terminal-demo";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const GITHUB_URL = "https://github.com/mindit-dev/mindit";

export default function HomePage() {
  return (
    <div className="min-h-dvh overflow-x-clip">
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-background/70 backdrop-blur-xl">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-6 px-6">
          <Link href="/" className="group flex items-center gap-2 text-lg font-semibold tracking-tight">
            <span className="flex size-7 items-center justify-center rounded-lg border border-brand/25 bg-brand/10 transition-colors group-hover:border-brand/50">
              <Sparkles className="size-3.5 text-brand transition-transform duration-500 group-hover:rotate-12" />
            </span>
            mindit<span className="text-brand">.</span>
          </Link>
          <nav className="hidden items-center gap-6 text-[13px] text-muted-foreground sm:flex">
            <a href="#modes" className="transition-colors hover:text-foreground">
              modes
            </a>
            <a href="#features" className="transition-colors hover:text-foreground">
              features
            </a>
            <a href="#how" className="transition-colors hover:text-foreground">
              how it works
            </a>
            <a href="#compare" className="transition-colors hover:text-foreground">
              why
            </a>
          </nav>
          <div className="ml-auto flex items-center gap-1.5">
            <a
              href={GITHUB_URL}
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "hidden sm:inline-flex")}
            >
              <Github /> github
            </a>
            <Link href="/chat" className={buttonVariants({ size: "sm", variant: "brand" })}>
              start chatting <ArrowRight />
            </Link>
          </div>
        </div>
      </header>

      <section className="relative overflow-hidden">
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div className="absolute left-1/2 top-[-240px] h-[560px] w-[900px] -translate-x-1/2 animate-aurora rounded-full bg-brand/20 blur-[140px]" />
          <div className="absolute right-[8%] top-44 size-72 animate-float rounded-full bg-mint/[0.07] blur-[110px]" />
          <div className="absolute inset-0 bg-grid opacity-70 [mask-image:radial-gradient(ellipse_62%_52%_at_50%_0%,black,transparent)]" />
          <div className="grain absolute inset-0" />
        </div>

        <div className="relative mx-auto w-full max-w-6xl px-6 pb-16 pt-20 sm:pt-28">
          <div className="mx-auto max-w-3xl text-center">
            <Reveal>
              <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1 text-[11px] text-muted-foreground backdrop-blur">
                <span className="relative flex size-1.5">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-mint opacity-60" />
                  <span className="relative inline-flex size-1.5 rounded-full bg-mint" />
                </span>
                open source · self-hostable · USDC on solana
              </span>
            </Reveal>

            <Reveal delay={80}>
              <h1 className="mt-6 text-balance text-5xl font-semibold leading-[0.98] tracking-[-0.045em] sm:text-7xl lg:text-[5.25rem]">
                your own chatgpt.
                <br />
                <span className="text-gradient">paid by the message.</span>
              </h1>
            </Reveal>

            <Reveal delay={160}>
              <p className="mx-auto mt-6 max-w-2xl text-pretty text-base leading-7 text-muted-foreground sm:text-lg sm:leading-8">
                your own chatgpt + image generator, powered by open models. users pay
                cents per use in USDC on solana. fork it, deploy it, earn from it.
              </p>
            </Reveal>

            <Reveal delay={240}>
              <div className="mt-8 flex flex-col items-center justify-center gap-2.5 sm:flex-row">
                <Link
                  href="/chat"
                  className={cn(buttonVariants({ size: "lg", variant: "brand" }), "w-full sm:w-auto")}
                >
                  start chatting <ArrowRight />
                </Link>
                <a
                  href={GITHUB_URL}
                  className={cn(
                    buttonVariants({ size: "lg", variant: "outline" }),
                    "w-full sm:w-auto",
                  )}
                >
                  <Github /> star the repo
                </a>
              </div>
            </Reveal>

            <Reveal delay={320}>
              <p className="mt-4 text-[11px] text-muted-foreground/70">
                no seed phrase. no gas. 10 free messages, then fractions of a cent.
              </p>
            </Reveal>
          </div>

          <Reveal delay={400} className="mx-auto mt-14 max-w-3xl">
            <TerminalDemo />
          </Reveal>

          <Reveal delay={480}>
            <div className="mx-auto mt-12 grid max-w-3xl grid-cols-2 gap-y-6 sm:grid-cols-4 sm:divide-x sm:divide-white/[0.06]">
              {[
                ["1 command", "local setup"],
                ["4 modes", "chat · image · audio · research"],
                ["10 free", "messages"],
                ["MIT", "licensed"],
              ].map(([value, label]) => (
                <div key={label} className="text-center">
                  <p className="text-lg font-medium tracking-tight">{value}</p>
                  <p className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground/60">
                    {label}
                  </p>
                </div>
              ))}
            </div>
          </Reveal>
        </div>
      </section>

      <div className="border-y border-white/[0.06] bg-white/[0.01] py-4">
        <div className="mask-fade-x overflow-hidden">
          <div className="flex w-max animate-marquee items-center gap-10">
            {[...PROVIDERS, ...PROVIDERS].map((provider, index) => (
              <span
                key={`${provider}-${index}`}
                className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.22em] text-muted-foreground/45"
              >
                <span className="size-1 rounded-full bg-brand/40" />
                {provider}
              </span>
            ))}
          </div>
        </div>
      </div>

      <section id="modes" className="mx-auto w-full max-w-6xl px-6 pb-4 pt-24">
        <Reveal>
          <SectionHeading
            eyebrow="four modes"
            title="chat. draw. speak. research."
            description="one composer, four backends. switch modes in a click and pay only for what you use."
          />
        </Reveal>
        <Reveal delay={80} className="mt-12">
          <ModesShowcase />
        </Reveal>
      </section>

      <section id="features" className="mx-auto w-full max-w-6xl px-6 pb-24 pt-20">
        <Reveal>
          <SectionHeading
            eyebrow="the product"
            title="a real AI app, not a wrapper with a stripe link."
            description="everything you need to launch a paid AI product, and nothing that locks you into someone else's cloud."
          />
        </Reveal>

        <div className="mt-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((feature, index) => (
            <Reveal key={feature.title} delay={index * 55} className={feature.span}>
              <div className="card-glow group relative flex h-full flex-col overflow-hidden rounded-2xl border border-white/[0.07] bg-white/[0.02] p-6 transition-colors duration-300 hover:bg-white/[0.035]">
                <div className="mb-5 flex size-9 items-center justify-center rounded-lg border border-white/[0.07] bg-white/[0.03] text-brand transition-colors duration-300 group-hover:border-brand/30 group-hover:bg-brand/10">
                  <feature.icon className="size-4" />
                </div>
                <h3 className="text-[15px] font-medium tracking-tight">{feature.title}</h3>
                <p className="mt-2 max-w-md text-[13px] leading-6 text-muted-foreground">
                  {feature.body}
                </p>
                {feature.chips && (
                  <div className="mt-auto flex flex-wrap gap-1.5 pt-5">
                    {feature.chips.map((chip) => (
                      <span
                        key={chip}
                        className="rounded-full border border-white/[0.06] bg-white/[0.02] px-2 py-0.5 font-mono text-[10px] text-muted-foreground/60"
                      >
                        {chip}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      <section id="how" className="border-y border-white/[0.06] bg-white/[0.012]">
        <div className="mx-auto w-full max-w-6xl px-6 py-24">
          <Reveal>
            <SectionHeading
              eyebrow="how it works"
              title="three steps. no crypto homework."
              description="normies never see a seed phrase or a gas fee. devs get the on-chain plumbing handled."
            />
          </Reveal>

          <div className="relative mt-12 grid gap-3 md:grid-cols-3">
            <div
              aria-hidden
              className="absolute left-[16%] right-[16%] top-11 hidden h-px bg-gradient-to-r from-transparent via-white/10 to-transparent md:block"
            />
            {STEPS.map((step, index) => (
              <Reveal key={step.title} delay={index * 80} className="relative">
                <div className="h-full rounded-2xl border border-white/[0.07] bg-background/80 p-6 backdrop-blur transition-colors hover:border-white/[0.12]">
                  <div className="flex items-center justify-between">
                    <div className="flex size-9 items-center justify-center rounded-lg border border-brand/20 bg-brand/10 text-brand">
                      <step.icon className="size-4" />
                    </div>
                    <span className="font-mono text-[11px] text-muted-foreground/40">
                      0{index + 1}
                    </span>
                  </div>
                  <h3 className="mt-5 text-[15px] font-medium tracking-tight">{step.title}</h3>
                  <p className="mt-2 text-[13px] leading-6 text-muted-foreground">{step.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section id="compare" className="mx-auto w-full max-w-6xl px-6 py-24">
        <Reveal>
          <SectionHeading
            eyebrow="the difference"
            title="same product. better plumbing."
            description="a typical AI wrapper rents everything and keeps the margin. mindit is yours."
          />
        </Reveal>

        <Reveal delay={80}>
          <div className="mt-12 overflow-hidden rounded-2xl border border-white/[0.07] bg-white/[0.012]">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-white/[0.06] text-[10px] uppercase tracking-[0.18em] text-muted-foreground/50">
                <tr>
                  <th className="px-5 py-4 font-medium"> </th>
                  <th className="px-5 py-4 font-medium">typical AI wrapper</th>
                  <th className="px-5 py-4 font-medium text-foreground/80">mindit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {COMPARISON.map((row) => (
                  <tr key={row.label} className="transition-colors hover:bg-white/[0.02]">
                    <td className="px-5 py-4 font-medium">{row.label}</td>
                    <td className="px-5 py-4 text-muted-foreground">{row.them}</td>
                    <td className="px-5 py-4">
                      <span className="inline-flex items-center gap-2">
                        <Check className="size-3.5 shrink-0 text-mint" />
                        {row.us}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Reveal>
      </section>

      <section className="mx-auto w-full max-w-6xl px-6 pb-24">
        <Reveal>
          <div className="relative overflow-hidden rounded-3xl border border-white/[0.08] bg-gradient-to-b from-brand/[0.12] via-card to-card px-6 py-16 text-center sm:py-20">
            <div
              aria-hidden
              className="pointer-events-none absolute left-1/2 top-0 h-64 w-[640px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand/25 blur-[100px]"
            />
            <div className="grain absolute inset-0" />
            <div className="relative">
              <Sparkles className="mx-auto size-6 text-brand" />
              <h2 className="mt-5 text-balance text-4xl font-semibold tracking-[-0.035em] sm:text-5xl">
                fork it. deploy it. earn from it.
              </h2>
              <p className="mx-auto mt-4 max-w-xl text-pretty text-sm leading-6 text-muted-foreground sm:text-base">
                one command to run it, an afternoon to rebrand it, and a pricing file
                between you and your first dollar.
              </p>
              <div className="mt-8 flex flex-col items-center justify-center gap-2.5 sm:flex-row">
                <Link href="/chat" className={buttonVariants({ size: "lg", variant: "brand" })}>
                  try the chat <ArrowRight />
                </Link>
                <a
                  href={`${GITHUB_URL}#quick-start`}
                  className={buttonVariants({ size: "lg", variant: "outline" })}
                >
                  <Server /> deploy in 10 minutes
                </a>
              </div>
            </div>
          </div>
        </Reveal>
      </section>

      <footer className="border-t border-white/[0.06]">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-4 px-6 py-8 text-[11px] text-muted-foreground/60 sm:flex-row">
          <p className="flex items-center gap-1.5">
            <span className="font-semibold text-foreground/80">
              mindit<span className="text-brand">.</span>
            </span>
            built for the open web. MIT licensed.
          </p>
          <div className="flex items-center gap-5">
            <Link href="/chat" className="transition-colors hover:text-foreground">
              chat
            </Link>
            <a href={GITHUB_URL} className="transition-colors hover:text-foreground">
              github
            </a>
            <a
              href={`${GITHUB_URL}/tree/main/docs`}
              className="transition-colors hover:text-foreground"
            >
              docs
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

function SectionHeading({
  eyebrow,
  title,
  description,
}: {
  eyebrow: string;
  title: string;
  description: string;
}) {
  return (
    <div className="mx-auto max-w-2xl text-center">
      <p className="flex items-center justify-center gap-2 font-mono text-[10px] uppercase tracking-[0.22em] text-brand-soft/80">
        <span className="h-px w-5 bg-gradient-to-r from-transparent to-brand/60" />
        {eyebrow}
        <span className="h-px w-5 bg-gradient-to-l from-transparent to-brand/60" />
      </p>
      <h2 className="mt-4 text-balance text-3xl font-semibold tracking-[-0.035em] sm:text-4xl">
        {title}
      </h2>
      <p className="mt-4 text-pretty text-sm leading-6 text-muted-foreground sm:text-[15px]">
        {description}
      </p>
    </div>
  );
}

const PROVIDERS = [
  "ollama",
  "deepseek",
  "openai-compatible",
  "groq",
  "together",
  "lm studio",
  "vllm",
  "comfyui",
];

const FEATURES = [
  {
    icon: CircleDollarSign,
    title: "pay per message",
    body: "USDC on solana, metered in fractions of a cent. no subscription, no minimum, no card on file.",
    span: "lg:col-span-2",
    chips: ["$0.00042 / chat", "no subscription", "settles in batches"],
  },
  {
    icon: Wallet,
    title: "login = wallet",
    body: "google or email in, embedded wallet out. phantom and backpack work too, with SIWS.",
    span: "",
  },
  {
    icon: Cpu,
    title: "bring your own model",
    body: "deepseek, ollama, or any openai-compatible endpoint. one interface, one env var.",
    span: "",
  },
  {
    icon: ImageIcon,
    title: "images as a tool",
    body: "the model decides when to draw and calls your image backend. pick an aspect ratio, get the picture, keep it, mint it later.",
    span: "lg:col-span-2",
    chips: ["replicate", "fal", "together", "comfyui", "5 aspect ratios"],
  },
  {
    icon: Server,
    title: "self-host or earn",
    body: "chat, image, audio and research out of the box. docker compose up locally, deploy anywhere, rebrand it and keep the margin.",
    span: "",
  },
  {
    icon: Receipt,
    title: "verifiable receipts",
    body: "usage roots go on-chain. prompts stay in your database. merkle receipts prove cost without doxxing chats. speech and images meter the same way.",
    span: "lg:col-span-2",
    chips: ["merkle root on-chain", "prompts stay private"],
  },
];

const STEPS = [
  {
    icon: Wallet,
    title: "sign in",
    body: "tap google or email. an embedded solana wallet is created for you. no extension, no seed phrase.",
  },
  {
    icon: Zap,
    title: "chat",
    body: "pick a model and go. responses stream instantly. ask for an image and the model calls the image tool.",
  },
  {
    icon: CircleDollarSign,
    title: "top up when low",
    body: "pay USDC on devnet or mainnet. balance lives in a PDA, usage settles in batches, not per message.",
  },
];

const COMPARISON = [
  { label: "billing", them: "stripe subscription", us: "USDC per use on solana" },
  { label: "signup", them: "email + password", us: "google/email → embedded wallet" },
  { label: "models", them: "one vendor", us: "open models + any OpenAI-compatible" },
  { label: "hosting", them: "their cloud only", us: "self-host with docker compose" },
  { label: "margin", them: "theirs", us: "yours" },
  { label: "usage receipts", them: "none", us: "on-chain merkle roots" },
];
