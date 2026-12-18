"use client";

import { memo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { motion } from "motion/react";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { AudioPlayer, AudioSkeleton } from "./audio-player";
import type { Source, UiMessage } from "./types";

const Markdown = memo(function Markdown({ content }: { content: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ children, ...props }) => (
            <a {...props} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});

function hostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function Message({
  message,
  streaming,
}: {
  message: UiMessage;
  streaming: boolean;
}) {
  if (message.role === "user") {
    return (
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 420, damping: 34 }}
        className="flex justify-end"
      >
        <div className="max-w-[88%] rounded-2xl rounded-br-md border border-white/[0.07] bg-white/[0.055] px-4 py-2.5 text-[15px] leading-6 text-foreground/90">
          {message.content}
        </div>
      </motion.div>
    );
  }

  const empty =
    !message.content &&
    !message.images?.length &&
    !message.audio &&
    !message.sources?.length &&
    !message.streaming &&
    !message.error;

  if (empty) return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 420, damping: 34 }}
      className="group flex gap-3.5"
    >
      <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border border-brand/20 bg-brand/10">
        <Sparkles className="size-3.5 text-brand" />
      </div>

      <div className="min-w-0 flex-1 pt-0.5">
        {message.mode === "image" && (
          <ImageContent message={message} streaming={streaming} />
        )}
        {message.mode === "audio" && (
          <div className="pt-0.5">
            {message.audio ? (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ type: "spring", stiffness: 400, damping: 32 }}
              >
                <AudioPlayer
                  src={message.audio.url}
                  mimeType={message.audio.mimeType}
                  voice={message.audio.voice}
                  label={message.provider ? `${message.provider}` : "audio"}
                />
              </motion.div>
            ) : (
              <AudioSkeleton status={message.status} />
            )}
          </div>
        )}
        {(message.mode === "chat" || message.mode === "research") && (
          <div>
            {message.mode === "research" && message.status && streaming && (
              <StatusLine label={message.status} />
            )}
            {message.sources && message.sources.length > 0 && (
              <Sources sources={message.sources} />
            )}

            {message.content.length > 0 && <Markdown content={message.content} />}

            {streaming && message.content.length > 0 && (
              <span className="ml-0.5 inline-block h-4 w-1.5 animate-caret rounded-sm bg-brand align-middle" />
            )}
            {streaming && message.content.length === 0 && <TypingDots />}
          </div>
        )}

        {message.error && (
          <p className="mt-2 rounded-xl border border-red-500/20 bg-red-500/[0.06] px-3.5 py-2.5 text-[12px] leading-5 text-red-300">
            {message.error}
          </p>
        )}

        {!streaming && !message.error && (
          <MessageMeta message={message} />
        )}
      </div>
    </motion.div>
  );
}

function ImageContent({ message, streaming }: { message: UiMessage; streaming: boolean }) {
  const ratio = (message.aspectRatio ?? "1:1").replace(":", " / ");
  const ratioValue = (() => {
    const [w, h] = (message.aspectRatio ?? "1:1").split(":").map(Number);
    return w && h ? w / h : 1;
  })();

  if (message.images && message.images.length > 0) {
    return (
      <div className="space-y-3">
        {message.images.map((image, index) => (
          <motion.div
            key={`${image.url.slice(0, 40)}-${index}`}
            initial={{ opacity: 0, scale: 0.98, filter: "blur(10px)" }}
            animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
            className="group/img relative overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.02]"
            style={{ aspectRatio: ratio, width: `min(100%, calc(58vh * ${ratioValue.toFixed(4)}))` }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={image.url}
              alt={message.content}
              className="size-full object-cover"
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-end bg-gradient-to-t from-black/70 via-black/10 to-transparent p-3 opacity-0 transition-opacity duration-300 group-hover/img:opacity-100">
              <div className="pointer-events-auto flex items-center gap-1.5">
                <a
                  href={image.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex size-8 items-center justify-center rounded-lg border border-white/15 bg-black/50 text-white/80 backdrop-blur transition-colors hover:text-white"
                  aria-label="open image"
                >
                  <ExternalLink className="size-3.5" />
                </a>
                <a
                  href={image.url}
                  download={`mindit-${index}.${image.mimeType.split("/")[1] ?? "png"}`}
                  className="flex size-8 items-center justify-center rounded-lg border border-white/15 bg-black/50 text-white/80 backdrop-blur transition-colors hover:text-white"
                  aria-label="download image"
                >
                  <Download className="size-3.5" />
                </a>
              </div>
            </div>
          </motion.div>
        ))}
      </div>
    );
  }

  if (!streaming) return null;

  return (
    <div
      className="relative w-full max-w-md overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.02]"
      style={{ aspectRatio: ratio, width: `min(100%, calc(52vh * ${ratioValue.toFixed(4)}))` }}
    >
      <div className="absolute inset-0 bg-[length:200%_100%] bg-gradient-to-r from-transparent via-white/[0.06] to-transparent animate-shimmer" />
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
        <div className="relative flex size-11 items-center justify-center">
          <span className="absolute inset-0 animate-ping rounded-2xl bg-brand/20" />
          <span className="relative flex size-11 items-center justify-center rounded-2xl border border-brand/25 bg-brand/10">
            <Sparkles className="size-5 text-brand" />
          </span>
        </div>
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground/60">
          {message.status ?? "painting"}…
        </p>
      </div>
    </div>
  );
}

function StatusLine({ label }: { label: string }) {
  return (
    <div className="mb-3 inline-flex animate-fade-in items-center gap-2 rounded-full border border-white/[0.07] bg-white/[0.02] px-3 py-1.5 text-[11px] text-muted-foreground">
      <span className="relative flex size-1.5">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand opacity-60" />
        <span className="relative inline-flex size-1.5 rounded-full bg-brand" />
      </span>
      {label}
    </div>
  );
}

function Sources({ sources }: { sources: Source[] }) {
  return (
    <div className="mb-4">
      <p className="mb-2 flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/45">
        <Globe className="size-3" /> sources
      </p>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {sources.map((source, index) => (
          <a
            key={source.url}
            href={source.url}
            target="_blank"
            rel="noreferrer"
            className="group/src flex items-start gap-2.5 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5 transition-colors hover:border-white/[0.12] hover:bg-white/[0.04]"
          >
            <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-brand/10 font-mono text-[9px] text-brand-soft">
              {index + 1}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[11.5px] leading-4 text-foreground/80 group-hover/src:text-foreground">
                {source.title}
              </span>
              <span className="mt-0.5 block truncate font-mono text-[9.5px] text-muted-foreground/45">
                {hostname(source.url)}
              </span>
            </span>
          </a>
        ))}
      </div>
    </div>
  );
}

function MessageMeta({ message }: { message: UiMessage }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard unavailable
    }
  }

  const hasMeta =
    message.content.length > 0 ||
    message.provider ||
    message.model ||
    typeof message.tokens === "number" ||
    typeof message.costUsd === "number";

  if (!hasMeta) return null;

  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-muted-foreground/40">
      {message.content.length > 0 && (
        <button
          type="button"
          onClick={() => void copy()}
          className="flex items-center gap-1 opacity-0 transition-all hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
        >
          {copied ? <Check className="size-3 text-mint" /> : <Copy className="size-3" />}
          {copied ? "copied" : "copy"}
        </button>
      )}
      {message.model && <span className="truncate">{message.model}</span>}
      {message.provider && (
        <span className={cn(message.demo && "text-amber-300/50")}>
          {message.provider}
          {message.demo ? " · offline demo" : ""}
        </span>
      )}
      {typeof message.tokens === "number" && message.tokens > 0 && (
        <span>{message.tokens} tokens</span>
      )}
      {typeof message.costUsd === "number" && message.costUsd > 0 && (
        <span className="text-mint/60">${message.costUsd.toFixed(6)}</span>
      )}
      {message.mode === "image" && message.aspectRatio && <span>{message.aspectRatio}</span>}
    </div>
  );
}

function TypingDots() {
  return (
    <div className="flex items-center gap-1 py-2">
      {[0, 1, 2].map((index) => (
        <span
          key={index}
          style={{ animationDelay: `${index * 140}ms` }}
          className="size-1.5 animate-typing rounded-full bg-brand/70"
        />
      ))}
    </div>
  );
}
