"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUp,
  Bot,
  CircleStop,
  Cpu,
  Sparkles,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn, formatUsd } from "@/lib/utils";

interface ModelOption {
  id: string;
  label?: string;
}

interface Provider {
  id: string;
  name: string;
  defaultModel: string;
  models: ModelOption[];
}

interface ModelsResponse {
  defaultProvider: string;
  providers: Provider[];
}

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
}

const SUGGESTIONS = [
  "explain solana accounts like i'm five",
  "write a haiku about micropayments",
  "draft a readme for my side project",
  "debug this typescript error",
];

export function ChatApp() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [providers, setProviders] = useState<Provider[]>([]);
  const [selection, setSelection] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cost, setCost] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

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
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages]);

  const [providerId, modelId] = selection.split("::");

  const options = useMemo(
    () =>
      providers.flatMap((provider) =>
        provider.models.map((model) => ({
          value: `${provider.id}::${model.id}`,
          label: `${provider.name} · ${model.label ?? model.id}`,
        })),
      ),
    [providers],
  );

  const canSend = input.trim().length > 0 && !streaming;

  async function send(override?: string) {
    const text = (override ?? input).trim();
    if (!text || streaming) return;

    setInput("");
    setError(null);

    const userMessage: Message = {
      id: crypto.randomUUID(),
      role: "user",
      content: text,
    };
    const assistantId = crypto.randomUUID();
    const history = [...messages, userMessage];
    setMessages([...history, { id: assistantId, role: "assistant", content: "" }]);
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

      await readEvents(response.body, (event, data) => {
        if (event === "token") {
          append(String((data as { text?: string }).text ?? ""));
        } else if (event === "done") {
          const done = data as { costUsd?: number };
          if (typeof done.costUsd === "number") {
            const delta = done.costUsd;
            setCost((previous) => previous + delta);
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
        previous.filter((message) => message.id !== assistantId || message.content.length > 0),
      );
    }
  }

  function stop() {
    abortRef.current?.abort();
  }

  return (
    <div className="flex h-dvh flex-col">
      <header className="sticky top-0 z-20 border-b border-border/70 bg-background/80 backdrop-blur-xl">
        <div className="mx-auto flex h-14 w-full max-w-3xl items-center gap-3 px-4">
          <Link href="/" className="text-[15px] font-semibold tracking-tight">
            mindit<span className="text-brand">.</span>
          </Link>
          <span className="hidden rounded-full border border-border px-2 py-0.5 text-[10px] uppercase tracking-widest text-muted-foreground sm:inline">
            devnet
          </span>

          <div className="ml-auto flex items-center gap-2">
            <div className="hidden items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground sm:flex">
              <Wallet className="size-3.5 text-mint" />
              free trial
            </div>
            <div
              className="flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 font-mono text-xs text-mint"
              title="estimated provider cost for this session"
            >
              <span className="text-muted-foreground">cost</span>
              {formatUsd(cost)}
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col overflow-hidden px-4">
        <div ref={scrollRef} className="scrollbar-thin flex-1 overflow-y-auto py-6">
          {messages.length === 0 ? (
            <EmptyState onPick={(suggestion) => void send(suggestion)} />
          ) : (
            <div className="space-y-6">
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

        {error && (
          <div className="mb-3 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-red-300">
            {error}
          </div>
        )}

        <div className="pb-4 pt-2">
          <div className="rounded-2xl border border-border bg-card p-2 shadow-[0_20px_60px_-20px_rgba(0,0,0,0.9)] focus-within:border-brand/40">
            <div className="flex items-center gap-2 px-2 pt-1">
              <Cpu className="size-3.5 shrink-0 text-muted-foreground" />
              <select
                aria-label="model"
                value={selection}
                onChange={(event) => setSelection(event.target.value)}
                className="max-w-[70%] cursor-pointer appearance-none truncate bg-transparent pr-4 text-xs text-muted-foreground outline-none hover:text-foreground"
              >
                {options.length === 0 && <option value="">loading models…</option>}
                {options.map((option) => (
                  <option key={option.value} value={option.value} className="bg-card text-foreground">
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <Textarea
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void send();
                }
              }}
              placeholder="ask anything…"
              rows={2}
              className="max-h-40 min-h-[52px] border-0 focus-visible:ring-0"
            />

            <div className="flex items-center justify-between px-2 pb-1">
              <p className="text-[11px] text-muted-foreground">
                enter to send · shift+enter for a new line
              </p>
              {streaming ? (
                <Button size="icon" variant="secondary" onClick={stop} aria-label="stop">
                  <CircleStop />
                </Button>
              ) : (
                <Button
                  size="icon"
                  variant="brand"
                  disabled={!canSend}
                  onClick={() => void send()}
                  aria-label="send"
                >
                  <ArrowUp />
                </Button>
              )}
            </div>
          </div>
          <p className="mt-2 text-center text-[11px] text-muted-foreground">
            mindit can make mistakes. check important stuff.
          </p>
        </div>
      </main>
    </div>
  );
}

function EmptyState({ onPick }: { onPick: (suggestion: string) => void }) {
  return (
    <div className="flex h-full min-h-[50vh] animate-rise flex-col items-center justify-center py-10 text-center">
      <div className="mb-5 flex size-12 items-center justify-center rounded-2xl border border-brand/30 bg-brand/10">
        <Sparkles className="size-6 text-brand" />
      </div>
      <h1 className="text-2xl font-semibold tracking-tight">what are we making?</h1>
      <p className="mt-2 max-w-md text-sm text-muted-foreground">
        chat with open models. pay only for what you use, in USDC on solana. the first
        messages are on us.
      </p>
      <div className="mt-6 grid w-full max-w-xl gap-2 sm:grid-cols-2">
        {SUGGESTIONS.map((suggestion) => (
          <button
            key={suggestion}
            onClick={() => onPick(suggestion)}
            className="rounded-xl border border-border bg-card/50 px-4 py-3 text-left text-sm text-muted-foreground transition hover:border-brand/40 hover:bg-card hover:text-foreground"
          >
            {suggestion}
          </button>
        ))}
      </div>
    </div>
  );
}

function MessageBubble({
  message,
  streaming,
}: {
  message: Message;
  streaming: boolean;
}) {
  const isUser = message.role === "user";

  return (
    <div className={cn("flex animate-rise gap-3", isUser && "justify-end")}>
      {!isUser && (
        <div className="mt-1 flex size-7 shrink-0 items-center justify-center rounded-full border border-border bg-card">
          <Bot className="size-4 text-brand" />
        </div>
      )}
      <div
        className={cn(
          "max-w-[85%] rounded-2xl px-4 py-3",
          isUser
            ? "bg-brand text-white"
            : "border border-border/60 bg-card/60 text-foreground",
        )}
      >
        {isUser ? (
          <p className="whitespace-pre-wrap text-[15px] leading-6">{message.content}</p>
        ) : (
          <div className="md">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown>
            {streaming && message.content.length > 0 && (
              <span className="ml-0.5 inline-block h-4 w-1.5 animate-blink rounded-sm bg-brand align-middle" />
            )}
            {streaming && message.content.length === 0 && <TypingDots />}
          </div>
        )}
      </div>
    </div>
  );
}

function TypingDots() {
  return (
    <span className="flex items-center gap-1 py-1.5">
      {[0, 1, 2].map((index) => (
        <span
          key={index}
          className="size-1.5 animate-pulse-soft rounded-full bg-brand"
          style={{ animationDelay: `${index * 120}ms` }}
        />
      ))}
    </span>
  );
}

async function readEvents(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: string, data: unknown) => void,
) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let match = /\r?\n\r?\n/.exec(buffer);
      while (match) {
        const raw = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        dispatchEvent(raw, onEvent);
        match = /\r?\n\r?\n/.exec(buffer);
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function dispatchEvent(
  raw: string,
  onEvent: (event: string, data: unknown) => void,
) {
  let event = "message";
  const data: string[] = [];

  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
  }

  if (data.length === 0) return;
  try {
    onEvent(event, JSON.parse(data.join("\n")));
  } catch {
    // ignore malformed frames
  }
}
