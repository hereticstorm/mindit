import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  Bot,
  Check,
  CircleDollarSign,
  Github,
  Image as ImageIcon,
  Server,
  Shield,
  Sparkles,
  Wallet,
  Zap,
} from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const GITHUB_URL = "https://github.com/mindit-dev/mindit";

export default function HomePage() {
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 border-b border-border/60 bg-background/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-6 px-6">
          <Link href="/" className="text-lg font-semibold tracking-tight">
            mindit<span className="text-brand">.</span>
          </Link>
          <nav className="hidden items-center gap-6 text-sm text-muted-foreground sm:flex">
            <a href="#features" className="transition hover:text-foreground">
              features
            </a>
            <a href="#how" className="transition hover:text-foreground">
              how it works
            </a>
            <a href="#compare" className="transition hover:text-foreground">
              why
            </a>
          </nav>
          <div className="ml-auto flex items-center gap-2">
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

      <section className="relative overflow-hidden bg-glow">
        <div className="pointer-events-none absolute inset-0 bg-grid [mask-image:radial-gradient(ellipse_70%_55%_at_50%_0%,black,transparent)]" />
        <div className="relative mx-auto w-full max-w-6xl px-6 pb-20 pt-20 sm:pt-28">
          <div className="mx-auto max-w-3xl text-center">
            <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card/60 px-3 py-1 text-xs text-muted-foreground">
              <span className="size-1.5 animate-pulse rounded-full bg-mint" />
              open source · self-hostable · USDC on solana
            </span>
            <h1 className="mt-6 text-balance text-5xl font-semibold tracking-[-0.04em] sm:text-7xl">
              your own chatgpt.
              <br />
              <span className="text-gradient">paid by the message.</span>
            </h1>
            <p className="mx-auto mt-6 max-w-2xl text-pretty text-lg leading-8 text-muted-foreground">
              your own chatgpt + image generator, powered by open models. users pay cents
              per use in USDC on solana. fork it, deploy it, earn from it.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link
                href="/chat"
                className={cn(buttonVariants({ size: "lg", variant: "brand" }), "w-full sm:w-auto")}
              >
                start chatting <ArrowRight />
              </Link>
              <a
                href={GITHUB_URL}
                className={cn(buttonVariants({ size: "lg", variant: "outline" }), "w-full sm:w-auto")}
              >
                <Github /> star the repo
              </a>
            </div>
            <p className="mt-4 text-xs text-muted-foreground">
              no seed phrase. no gas. 10 free messages, then fractions of a cent.
            </p>
          </div>

          <div className="mx-auto mt-14 max-w-3xl overflow-hidden rounded-2xl border border-border bg-card/80 shadow-[0_40px_120px_-40px_rgba(0,0,0,1)] backdrop-blur">
            <div className="flex items-center gap-2 border-b border-border px-4 py-3">
              <span className="size-2.5 rounded-full bg-red-500/70" />
              <span className="size-2.5 rounded-full bg-yellow-500/70" />
              <span className="size-2.5 rounded-full bg-green-500/70" />
              <span className="ml-2 font-mono text-[11px] text-muted-foreground">
                ~/mindit
              </span>
            </div>
            <div className="space-y-1 p-5 font-mono text-[13px] leading-6">
              <p>
                <span className="text-mint">$</span> git clone {GITHUB_URL}.git
              </p>
              <p>
                <span className="text-mint">$</span> cd mindit && docker compose up
              </p>
              <p className="text-muted-foreground">
                # postgres, redis, ollama and the app are up
              </p>
              <p className="text-muted-foreground"># open http://localhost:3000</p>
              <p className="pt-3">
                <span className="text-brand">you</span>{" "}
                <span className="text-muted-foreground">›</span> explain solana PDAs in
                one paragraph
              </p>
              <p className="text-muted-foreground">
                <span className="text-brand">mindit</span>{" "}
                <span className="text-muted-foreground">›</span> a program derived
                address is an account address owned by a program, derived from seeds
                plus the program id…
              </p>
              <p className="text-muted-foreground">
                <span className="text-mint">done</span> · 214 tokens ·{" "}
                <span className="text-mint">$0.00042</span>
              </p>
            </div>
          </div>

          <div className="mx-auto mt-10 grid max-w-3xl grid-cols-2 gap-3 text-center sm:grid-cols-4">
            {[
              ["1 command", "local setup"],
              ["10 free", "messages"],
              ["MIT", "licensed"],
              ["devnet", "ready"],
            ].map(([value, label]) => (
              <div key={label} className="rounded-xl border border-border/60 bg-card/40 px-3 py-4">
                <p className="text-lg font-semibold tracking-tight">{value}</p>
                <p className="text-[11px] uppercase tracking-widest text-muted-foreground">
                  {label}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="features" className="mx-auto w-full max-w-6xl px-6 py-24">
        <SectionHeading
          eyebrow="the product"
          title="a real AI app, not a wrapper with a stripe link."
          description="everything you need to launch a paid AI product, and nothing that locks you into someone else's cloud."
        />
        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((feature) => (
            <div
              key={feature.title}
              className="group rounded-2xl border border-border bg-card/40 p-6 transition hover:border-brand/30 hover:bg-card/70"
            >
              <div className="mb-5 flex size-10 items-center justify-center rounded-xl border border-border bg-background text-brand transition group-hover:border-brand/30">
                <feature.icon className="size-5" />
              </div>
              <h3 className="font-medium tracking-tight">{feature.title}</h3>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">{feature.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="how" className="border-y border-border/60 bg-card/20">
        <div className="mx-auto w-full max-w-6xl px-6 py-24">
          <SectionHeading
            eyebrow="how it works"
            title="three steps. no crypto homework."
            description="normies never see a seed phrase or a gas fee. devs get the on-chain plumbing handled."
          />
          <div className="mt-12 grid gap-4 md:grid-cols-3">
            {STEPS.map((step, index) => (
              <div key={step.title} className="relative rounded-2xl border border-border bg-background p-6">
                <span className="absolute right-5 top-5 font-mono text-xs text-muted-foreground">
                  0{index + 1}
                </span>
                <step.icon className="size-6 text-brand" />
                <h3 className="mt-5 font-medium tracking-tight">{step.title}</h3>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">{step.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="compare" className="mx-auto w-full max-w-6xl px-6 py-24">
        <SectionHeading
          eyebrow="the difference"
          title="same product. better plumbing."
          description="a typical AI wrapper rents everything and keeps the margin. mindit is yours."
        />
        <div className="mt-12 overflow-hidden rounded-2xl border border-border">
          <table className="w-full text-left text-sm">
            <thead className="bg-card/70 text-xs uppercase tracking-widest text-muted-foreground">
              <tr>
                <th className="px-5 py-4 font-medium"> </th>
                <th className="px-5 py-4 font-medium">typical AI wrapper</th>
                <th className="px-5 py-4 font-medium text-foreground">mindit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {COMPARISON.map((row) => (
                <tr key={row.label} className="bg-background/40">
                  <td className="px-5 py-4 font-medium">{row.label}</td>
                  <td className="px-5 py-4 text-muted-foreground">{row.them}</td>
                  <td className="px-5 py-4">
                    <span className="inline-flex items-center gap-2">
                      <Check className="size-4 shrink-0 text-mint" />
                      {row.us}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="relative overflow-hidden border-t border-border/60">
        <div className="pointer-events-none absolute inset-0 bg-glow opacity-70" />
        <div className="relative mx-auto w-full max-w-3xl px-6 py-24 text-center">
          <Sparkles className="mx-auto size-7 text-brand" />
          <h2 className="mt-6 text-balance text-4xl font-semibold tracking-[-0.03em] sm:text-5xl">
            fork it. deploy it. earn from it.
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-pretty text-muted-foreground">
            one command to run it, an afternoon to rebrand it, and a pricing file between
            you and your first dollar.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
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
      </section>

      <footer className="border-t border-border/60">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-4 px-6 py-8 text-xs text-muted-foreground sm:flex-row">
          <p>
            <span className="font-semibold text-foreground">mindit</span>
            <span className="text-brand">.</span> built for the open web. MIT licensed.
          </p>
          <div className="flex items-center gap-5">
            <Link href="/chat" className="transition hover:text-foreground">
              chat
            </Link>
            <a href={GITHUB_URL} className="transition hover:text-foreground">
              github
            </a>
            <a
              href={`${GITHUB_URL}/tree/main/docs`}
              className="transition hover:text-foreground"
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
      <p className="text-xs uppercase tracking-[0.2em] text-brand-soft">{eyebrow}</p>
      <h2 className="mt-3 text-balance text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">
        {title}
      </h2>
      <p className="mt-4 text-pretty text-sm leading-6 text-muted-foreground sm:text-base">
        {description}
      </p>
    </div>
  );
}

const FEATURES = [
  {
    icon: CircleDollarSign,
    title: "pay per message",
    body: "USDC on solana, metered in fractions of a cent. no subscription, no minimum, no card on file.",
  },
  {
    icon: Wallet,
    title: "login = wallet",
    body: "google or email in, embedded wallet out. phantom and backpack work too, with SIWS.",
  },
  {
    icon: Bot,
    title: "bring your own model",
    body: "deepseek, ollama, or any openai-compatible endpoint. one interface, one env var.",
  },
  {
    icon: ImageIcon,
    title: "images as a tool",
    body: "the model decides when to draw and calls your image backend. replicate, fal, together or comfyui.",
  },
  {
    icon: Server,
    title: "self-host or earn",
    body: "docker compose up locally, deploy anywhere. rebrand it and keep the margin.",
  },
  {
    icon: Shield,
    title: "verifiable, not invasive",
    body: "usage roots go on-chain. prompts stay in your database. Merkle receipts prove cost without doxxing chats.",
  },
  {
    icon: Zap,
    title: "gasless for users",
    body: "the app is fee payer. users top up once and forget the chain exists.",
  },
  {
    icon: BarChart3,
    title: "admin dashboard",
    body: "revenue, cost per model, top users and margin. a pricing file sets what each message costs.",
  },
  {
    icon: Sparkles,
    title: "free trial, guarded",
    body: "ten messages on the house with rate limits and per-account, IP and device-signal abuse checks.",
  },
];

const STEPS = [
  {
    icon: Wallet,
    title: "sign in",
    body: "tap google or email. an embedded solana wallet is created for you. no extension, no seed phrase.",
  },
  {
    icon: Bot,
    title: "chat",
    body: "pick a model and go. responses stream instantly. ask for an image and the model calls the image tool.",
  },
  {
    icon: CircleDollarSign,
    title: "top up when low",
    body: "pay USDC on devnet or mainnet. your balance lives in a PDA, usage settles in batches, not per message.",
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
