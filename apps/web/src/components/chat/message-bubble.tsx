"use client";

import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy, Sparkles } from "lucide-react";
import type { ChatMessage } from "./types";

export function MessageBubble({
  message,
  streaming,
}: {
  message: ChatMessage;
  streaming: boolean;
}) {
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

  if (message.role === "user") {
    return (
      <div className="flex animate-slide-in-right justify-end">
        <div className="max-w-[88%] rounded-2xl rounded-br-md border border-white/[0.07] bg-white/[0.05] px-4 py-2.5 text-[15px] leading-6 text-foreground/90">
          {message.content}
        </div>
      </div>
    );
  }

  return (
    <div className="group flex animate-fade-up gap-3">
      <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border border-brand/20 bg-brand/10">
        <Sparkles className="size-3.5 text-brand" />
      </div>

      <div className="min-w-0 flex-1 pt-0.5">
        <div className="md">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown>
          {streaming && message.content.length > 0 && (
            <span className="ml-0.5 inline-block h-4 w-1.5 animate-caret rounded-sm bg-brand align-middle" />
          )}
        </div>

        {streaming && message.content.length === 0 && <TypingDots />}

        {!streaming && message.content.length > 0 && (
          <div className="mt-2 flex items-center gap-3 text-[10px] text-muted-foreground/45">
            <button
              type="button"
              onClick={() => void copy()}
              className="flex items-center gap-1 opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100"
            >
              {copied ? <Check className="size-3 text-mint" /> : <Copy className="size-3" />}
              {copied ? "copied" : "copy"}
            </button>
            {message.model && <span className="truncate">{message.model}</span>}
            {typeof message.tokens === "number" && message.tokens > 0 && (
              <span>{message.tokens} tokens</span>
            )}
            {typeof message.costUsd === "number" && message.costUsd > 0 && (
              <span className="text-mint/60">${message.costUsd.toFixed(6)}</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function TypingDots() {
  return (
    <div className="flex items-center gap-1 py-2">
      {[0, 1, 2].map((index) => (
        <span
          key={index}
          className="size-1.5 animate-typing rounded-full bg-brand/70"
          style={{ animationDelay: `${index * 140}ms` }}
        />
      ))}
    </div>
  );
}
