"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowDown, Plus, Sparkles, Wallet, X } from "lucide-react";
import { readServerEvents } from "@/lib/sse-client";
import { AnimatedUsd } from "./animated-usd";
import { Composer } from "./composer";
import { EmptyState } from "./empty-state";
import { MessageBubble } from "./message-bubble";
import type { ChatMessage, ModelsResponse, Provider } from "./types";

export function ChatApp() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [providers, setProviders] = useState<Provider[]>([]);
  const [selection, setSelection] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cost, setCost] = useState(0);
  const [showJump, setShowJump] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinToBottom = useRef(true);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/models")
      .then((response) =>
        response.ok
          ? (response.json() as Promise<ModelsResponse>)
          : Promise.reject(new Error("could not load models")),
      )
      .then((data) => {
        if (cancelled) return;
        setProviders(data.providers);
        const preferred =
          data.providers.find((provider) => provider.id === data.defaultProvider) ??
          data.providers[0];
        if (preferred) setSelection(`${preferred.id}::${preferred.defaultModel}`);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "could not load models");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const element = scrollRef.current;
    if (element && pinToBottom.current) element.scrollTop = element.scrollHeight;
  }, [messages]);

  const [providerId, modelId] = selection.split("::");

  function onScroll() {
    const element = scrollRef.current;
    if (!element) return;
    const nearBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight < 120;
    pinToBottom.current = nearBottom;
    setShowJump(!nearBottom && messages.length > 0);
  }

  function scrollToBottom() {
    const element = scrollRef.current;
    if (!element) return;
    pinToBottom.current = true;
    setShowJump(false);
    element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
  }

  async function send(override?: string) {
    const text = (override ?? input).trim();
    if (!text || streaming) return;

    setInput("");
    setError(null);
    pinToBottom.current = true;
    setShowJump(false);

    const userMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content: text,
    };
    const assistantId = crypto.randomUUID();
    const history = [...messages, userMessage];
    const providerName = providers.find((provider) => provider.id === providerId)?.name;
    const modelLabel = [providerName, modelId].filter(Boolean).join(" · ") || undefined;

    setMessages([
      ...history,
      { id: assistantId, role: "assistant", content: "", model: modelLabel },
    ]);
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    const append = (delta: string) => {
      setMessages((previous) =>
        previous.map((message) =>
          message.id === assistantId
            ? { ...message, content: message.content + delta }
            : message,
        ),
      );
    };

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          messages: history.map(({ role, content }) => ({ role, content })),
          providerId,
          model: modelId,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(payload?.error ?? `request failed (${response.status})`);
      }
      if (!response.body) throw new Error("no response body");

      await readServerEvents(response.body, (event, data) => {
        if (event === "token") {
          append(String((data as { text?: string }).text ?? ""));
        } else if (event === "done") {
          const done = data as {
            costUsd?: number;
            usage?: { inputTokens?: number; outputTokens?: number };
          };
          const tokens =
            (done.usage?.inputTokens ?? 0) + (done.usage?.outputTokens ?? 0);
          const deltaCost = done.costUsd;
          setMessages((previous) =>
            previous.map((message) =>
              message.id === assistantId
                ? { ...message, tokens, costUsd: deltaCost }
                : message,
            ),
          );
          if (typeof deltaCost === "number" && deltaCost > 0) {
            setCost((previous) => previous + deltaCost);
          }
        } else if (event === "error") {
          setError(
            String((data as { message?: string }).message ?? "the model call failed"),
          );
        }
      });
    } catch (cause) {
      if ((cause as Error).name !== "AbortError") {
        setError(cause instanceof Error ? cause.message : "something went wrong");
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
      setMessages((previous) =>
        previous.filter(
          (message) => message.id !== assistantId || message.content.length > 0,
        ),
      );
    }
  }

  function stop() {
    abortRef.current?.abort();
  }

  function newChat() {
    if (streaming) return;
    setMessages([]);
    setError(null);
    setCost(0);
    setInput("");
    setShowJump(false);
    pinToBottom.current = true;
  }

  return (
    <div className="flex h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-background/70 backdrop-blur-xl">
        <div className="mx-auto flex h-14 w-full max-w-4xl items-center gap-2.5 px-3 sm:px-4">
          <Link
            href="/"
            className="group flex items-center gap-2 text-[15px] font-semibold tracking-tight"
          >
            <span className="flex size-6 items-center justify-center rounded-md border border-brand/25 bg-brand/10">
              <Sparkles className="size-3 text-brand transition-transform duration-500 group-hover:rotate-12" />
            </span>
            mindit<span className="text-brand">.</span>
          </Link>

          <span className="hidden items-center gap-1.5 rounded-full border border-white/[0.07] px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground/60 sm:inline-flex">
            <span className="size-1 rounded-full bg-mint" />
            devnet
          </span>

          <div className="ml-auto flex items-center gap-1.5">
            <div className="hidden items-center gap-1.5 rounded-full border border-white/[0.07] bg-white/[0.02] px-2.5 py-1.5 text-[10px] text-muted-foreground/70 sm:flex">
              <Wallet className="size-3 text-mint" />
              free trial
            </div>
            <div
              className="flex items-center gap-1.5 rounded-full border border-white/[0.07] bg-white/[0.02] px-2.5 py-1.5 font-mono text-[10px]"
              title="estimated provider cost for this session"
            >
              <span className="text-muted-foreground/50">cost</span>
              <span className="text-mint">
                <AnimatedUsd value={cost} />
              </span>
            </div>
            <button
              type="button"
              onClick={newChat}
              disabled={streaming || messages.length === 0}
              aria-label="new chat"
              className="flex h-8 items-center gap-1.5 rounded-full border border-white/[0.07] px-2.5 text-[10px] text-muted-foreground transition-colors hover:border-white/[0.14] hover:text-foreground disabled:opacity-30"
            >
              <Plus className="size-3" />
              <span className="hidden sm:inline">new</span>
            </button>
          </div>
        </div>
      </header>

      <main className="relative mx-auto flex w-full max-w-4xl flex-1 flex-col overflow-hidden px-3 sm:px-4">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          className="scrollbar-thin flex-1 overflow-y-auto"
        >
          {messages.length === 0 ? (
            <EmptyState onPick={(prompt) => void send(prompt)} />
          ) : (
            <div className="mx-auto w-full max-w-3xl space-y-8 py-8">
              {messages.map((message, index) => (
                <MessageBubble
                  key={message.id}
                  message={message}
                  streaming={streaming && index === messages.length - 1}
                />
              ))}
            </div>
          )}
        </div>

        {showJump && (
          <button
            type="button"
            onClick={scrollToBottom}
            aria-label="scroll to bottom"
            className="absolute bottom-36 left-1/2 z-20 -translate-x-1/2 animate-scale-in rounded-full border border-white/[0.09] bg-card/90 p-2 text-muted-foreground shadow-xl backdrop-blur transition-colors hover:text-foreground"
          >
            <ArrowDown className="size-4" />
          </button>
        )}

        <div className="mx-auto w-full max-w-3xl">
          {error && (
            <div className="mb-2 flex animate-fade-up items-start gap-2.5 rounded-xl border border-red-500/20 bg-red-500/[0.06] px-3.5 py-2.5 text-[12px] leading-5 text-red-300">
              <p className="flex-1">{error}</p>
              <button
                type="button"
                onClick={() => setError(null)}
                aria-label="dismiss error"
                className="mt-0.5 text-red-300/60 transition-colors hover:text-red-200"
              >
                <X className="size-3.5" />
              </button>
            </div>
          )}

          <div className="pb-4 pt-2">
            <Composer
              value={input}
              onChange={setInput}
              onSend={() => void send()}
              onStop={stop}
              streaming={streaming}
              providers={providers}
              selection={selection}
              onSelectionChange={setSelection}
            />
            <p className="mt-2 text-center text-[10px] text-muted-foreground/40">
              mindit can make mistakes. check important stuff.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
