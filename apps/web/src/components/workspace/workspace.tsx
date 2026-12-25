"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowDown, Menu, PanelLeft, Wallet, X } from "lucide-react";
import { readServerEvents } from "@/lib/sse-client";
import { cn } from "@/lib/utils";
import { AnimatedUsd } from "./animated-usd";
import { Composer } from "./composer";
import { CreditsDialog } from "./credits-dialog";
import { EmptyState } from "./empty-state";
import { Message } from "./message";
import { ModeTabs } from "./mode-tabs";
import { modeConfig, type AspectRatio } from "./modes";
import { Sidebar } from "./sidebar";
import type { BillingState, Capabilities, Mode, UiMessage } from "./types";
import { createMessageId, useConversations } from "./use-conversations";

async function readError(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as { error?: string };
    return payload.error ?? `request failed (${response.status})`;
  } catch {
    return `request failed (${response.status})`;
  }
}

function isAbort(cause: unknown): boolean {
  return cause instanceof Error && cause.name === "AbortError";
}

export function Workspace() {
  const {
    conversations,
    active,
    activeId,
    hydrated,
    setActiveId,
    createConversation,
    deleteConversation,
    appendMessage,
    updateMessage,
  } = useConversations();

  const [draftMode, setDraftMode] = useState<Mode>("chat");
  const [input, setInput] = useState("");
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("1:1");
  const [voice, setVoice] = useState("");
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [selection, setSelection] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [showJump, setShowJump] = useState(false);
  const [billing, setBilling] = useState<BillingState | null>(null);
  const [creditsOpen, setCreditsOpen] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinRef = useRef(true);
  const requestedModeRef = useRef<Mode | null>(null);

  // credit balance + payment config for this browser session (httpOnly cookie identity)
  const refreshBilling = useCallback(async () => {
    try {
      const response = await fetch("/api/billing/me", { cache: "no-store" });
      if (!response.ok) return;
      setBilling((await response.json()) as BillingState);
    } catch {
      // balance display is non-critical
    }
  }, []);

  useEffect(() => {
    void refreshBilling();
  }, [refreshBilling]);

  // capabilities
  useEffect(() => {
    let cancelled = false;
    fetch("/api/models")
      .then((response) =>
        response.ok
          ? (response.json() as Promise<Capabilities>)
          : Promise.reject(new Error("could not load models")),
      )
      .then((data) => {
        if (cancelled) return;
        setCaps(data);
        const preferred =
          data.providers.find((provider) => provider.id === data.defaultProvider) ??
          data.providers[0];
        if (preferred) setSelection(`${preferred.id}::${preferred.defaultModel}`);
        if (data.audio.voices[0]) setVoice(data.audio.voices[0].id);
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

  // sidebar default: open on wide screens, closed on narrow.
  // also supports /chat?mode=image|audio|research deep links.
  useEffect(() => {
    if (window.innerWidth < 1024) setSidebarOpen(false);
    const requested = new URLSearchParams(window.location.search).get("mode");
    if (requested === "chat" || requested === "image" || requested === "audio" || requested === "research") {
      requestedModeRef.current = requested;
      setDraftMode(requested);
    }
  }, []);

  // ?mode= wins over the remembered conversation: it opens a fresh draft in
  // that mode unless the active conversation is already in the same mode.
  useEffect(() => {
    if (!hydrated) return;
    const requested = requestedModeRef.current;
    if (!requested) return;
    requestedModeRef.current = null;
    if (active && active.mode !== requested) setActiveId(null);
    setDraftMode(requested);
  }, [hydrated, active, setActiveId]);

  // stop any in-flight request on unmount
  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const currentMode: Mode = active?.mode ?? draftMode;
  const config = modeConfig(currentMode);
  const messages = useMemo(() => active?.messages ?? [], [active]);
  const cost = useMemo(
    () =>
      conversations.reduce(
        (total, conversation) =>
          total +
          conversation.messages.reduce((sum, message) => sum + (message.costUsd ?? 0), 0),
        0,
      ),
    [conversations],
  );

  // keep the view pinned to the bottom while streaming
  useEffect(() => {
    const element = scrollRef.current;
    if (element && pinRef.current) element.scrollTop = element.scrollHeight;
  }, [messages]);

  const abortCurrent = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const newChat = useCallback(() => {
    abortRef.current?.abort();
    setBusy(false);
    if (active && active.messages.length === 0) {
      setDraftMode(active.mode);
      deleteConversation(active.id);
    } else {
      setDraftMode(currentMode);
      setActiveId(null);
    }
    setInput("");
    setError(null);
    setMobileOpen(false);
    pinRef.current = true;
    setShowJump(false);
  }, [active, currentMode, deleteConversation, setActiveId]);

  // ⌘K / ctrl+K starts a new chat
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        newChat();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [newChat]);

  const selectMode = useCallback(
    (mode: Mode) => {
      if (mode === currentMode) return;
      abortRef.current?.abort();
      setBusy(false);
      if (active && active.messages.length === 0) deleteConversation(active.id);
      setActiveId(null);
      setDraftMode(mode);
      setInput("");
      setError(null);
    },
    [active, currentMode, deleteConversation, setActiveId],
  );

  const selectConversation = useCallback(
    (id: string) => {
      if (id === activeId) {
        setMobileOpen(false);
        return;
      }
      abortRef.current?.abort();
      setBusy(false);
      setActiveId(id);
      setInput("");
      setError(null);
      setMobileOpen(false);
      pinRef.current = true;
      setShowJump(false);
    },
    [activeId, setActiveId],
  );

  const handleDelete = useCallback(
    (id: string) => {
      if (id === activeId) {
        abortRef.current?.abort();
        setBusy(false);
        setDraftMode(currentMode);
        setError(null);
      }
      deleteConversation(id);
    },
    [activeId, currentMode, deleteConversation],
  );

  function onScroll() {
    const element = scrollRef.current;
    if (!element) return;
    const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 120;
    pinRef.current = nearBottom;
    setShowJump(!nearBottom && messages.length > 0);
  }

  function scrollToBottom() {
    const element = scrollRef.current;
    if (!element) return;
    pinRef.current = true;
    setShowJump(false);
    element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
  }

  async function send(override?: string) {
    const text = (override ?? input).trim();
    if (!text || busy) return;

    const mode = currentMode;
    setInput("");
    setError(null);
    pinRef.current = true;
    setShowJump(false);

    const conversation = active ?? createConversation(mode);
    const convId = conversation.id;
    const history = conversation.messages;

    const userMessage: UiMessage = {
      id: createMessageId(),
      role: "user",
      mode,
      content: text,
    };
    const assistantId = createMessageId();
    const assistantMessage: UiMessage = {
      id: assistantId,
      role: "assistant",
      mode,
      content: "",
      streaming: true,
      status:
        mode === "image"
          ? "painting"
          : mode === "audio"
            ? "composing"
            : mode === "research"
              ? "starting"
              : undefined,
      aspectRatio: mode === "image" ? aspectRatio : undefined,
    };

    appendMessage(convId, userMessage);
    appendMessage(convId, assistantMessage);
    setBusy(true);

    const controller = new AbortController();
    abortRef.current = controller;
    const patch = (updater: (message: UiMessage) => UiMessage) =>
      updateMessage(convId, assistantId, updater);

    try {
      if (mode === "chat" || mode === "research") {
        const [providerId, modelId] = selection.split("::");
        const providerName = caps?.providers.find((provider) => provider.id === providerId)?.name;
        const modelLabel = [providerName, modelId].filter(Boolean).join(" · ") || undefined;
        patch((message) => ({ ...message, model: modelLabel }));

        if (mode === "chat") {
          const apiMessages = [...history, userMessage]
            .filter(
              (message) =>
                message.role === "user" ||
                (message.role === "assistant" &&
                  message.mode === "chat" &&
                  message.content.length > 0),
            )
            .map(({ role, content }) => ({ role, content }));

          const response = await fetch("/api/chat", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ messages: apiMessages, providerId, model: modelId, modelKey: providerId === "lora" ? modelId : undefined }),
            signal: controller.signal,
          });
          if (!response.ok) throw new Error(await readError(response));
          if (!response.body) throw new Error("no response body");

          await readServerEvents(response.body, (event, data) => {
            if (event === "token") {
              const delta = String((data as { text?: string }).text ?? "");
              patch((message) => ({ ...message, content: message.content + delta }));
            } else if (event === "done") {
              const done = data as {
                costUsd?: number;
                usage?: { inputTokens?: number; outputTokens?: number };
              };
              const tokens =
                (done.usage?.inputTokens ?? 0) + (done.usage?.outputTokens ?? 0);
              patch((message) => ({
                ...message,
                tokens,
                costUsd: done.costUsd ?? 0,
                streaming: false,
                status: undefined,
              }));
            } else if (event === "error") {
              patch((message) => ({
                ...message,
                streaming: false,
                status: undefined,
                error: String((data as { message?: string }).message ?? "the model call failed"),
              }));
            }
          });
        } else {
          const response = await fetch("/api/research", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ query: text, providerId, model: modelId, modelKey: providerId === "lora" ? modelId : undefined }),
            signal: controller.signal,
          });
          if (!response.ok) throw new Error(await readError(response));
          if (!response.body) throw new Error("no response body");

          await readServerEvents(response.body, (event, data) => {
            if (event === "status") {
              patch((message) => ({
                ...message,
                status: String((data as { label?: string }).label ?? ""),
              }));
            } else if (event === "sources") {
              const sources = (data as { sources?: UiMessage["sources"] }).sources ?? [];
              patch((message) => ({ ...message, sources }));
            } else if (event === "token") {
              const delta = String((data as { text?: string }).text ?? "");
              patch((message) => ({ ...message, content: message.content + delta }));
            } else if (event === "done") {
              const done = data as {
                costUsd?: number;
                usage?: { inputTokens?: number; outputTokens?: number };
              };
              const tokens =
                (done.usage?.inputTokens ?? 0) + (done.usage?.outputTokens ?? 0);
              patch((message) => ({
                ...message,
                tokens,
                costUsd: done.costUsd ?? 0,
                streaming: false,
                status: undefined,
              }));
            } else if (event === "error") {
              patch((message) => ({
                ...message,
                streaming: false,
                status: undefined,
                error: String((data as { message?: string }).message ?? "the research call failed"),
              }));
            }
          });
        }
      } else if (mode === "image") {
        patch((message) => ({ ...message, status: "painting" }));
        const response = await fetch("/api/images", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ prompt: text, aspectRatio }),
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(await readError(response));
        const payload = (await response.json()) as {
          provider: string;
          demo: boolean;
          images: NonNullable<UiMessage["images"]>;
          costUsd: number;
        };
        patch((message) => ({
          ...message,
          images: payload.images,
          provider: payload.provider,
          demo: payload.demo,
          costUsd: payload.costUsd,
          streaming: false,
          status: undefined,
        }));
      } else {
        patch((message) => ({ ...message, status: "composing" }));
        const response = await fetch("/api/audio", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text, voice: voice || undefined }),
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(await readError(response));
        const payload = (await response.json()) as {
          provider: string;
          demo: boolean;
          voice: string;
          mimeType: string;
          audio: string;
          costUsd: number;
        };
        patch((message) => ({
          ...message,
          audio: { url: payload.audio, mimeType: payload.mimeType, voice: payload.voice },
          provider: payload.provider,
          demo: payload.demo,
          costUsd: payload.costUsd,
          streaming: false,
          status: undefined,
        }));
      }
    } catch (cause) {
      if (isAbort(cause)) {
        patch((message) => ({ ...message, streaming: false, status: undefined }));
      } else {
        patch((message) => ({
          ...message,
          streaming: false,
          status: undefined,
          error: cause instanceof Error ? cause.message : "something went wrong",
        }));
      }
    } finally {
      setBusy(false);
      if (abortRef.current === controller) abortRef.current = null;
      void refreshBilling();
    }
  }

  const demoHint =
    currentMode === "image"
      ? Boolean(caps?.image.demo)
      : currentMode === "audio"
        ? Boolean(caps?.audio.demo)
        : false;

  const footerHint =
    currentMode === "image"
      ? demoHint
        ? "offline demo · add an image provider key in .env for real output"
        : "generated by mindit · saved with this chat"
      : currentMode === "audio"
        ? demoHint
          ? "offline demo · add an audio provider key in .env for real speech"
          : "generated by mindit · saved with this chat"
        : currentMode === "research"
          ? "searches the web · cites its sources · prompts stay private"
          : "mindit can make mistakes. check important stuff.";

  return (
    <div className="flex h-dvh overflow-hidden">
      <Sidebar
        open={sidebarOpen}
        mobileOpen={mobileOpen}
        onMobileClose={() => setMobileOpen(false)}
        conversations={conversations}
        activeId={activeId}
        onSelect={selectConversation}
        onNew={newChat}
        onDelete={handleDelete}
        billing={billing}
        onAddCredit={() => setCreditsOpen(true)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-white/[0.06] px-3 sm:px-4">
          <div className="flex flex-1 items-center gap-1">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="open sidebar"
              className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground md:hidden"
            >
              <Menu className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => setSidebarOpen((previous) => !previous)}
              aria-label={sidebarOpen ? "collapse sidebar" : "expand sidebar"}
              className="hidden rounded-lg p-2 text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground md:inline-flex"
            >
              <PanelLeft className="size-4" />
            </button>
          </div>

          <ModeTabs mode={currentMode} onChange={selectMode} />

          <div className="flex flex-1 items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setCreditsOpen(true)}
              title="credit balance · add USDC credit"
              className="flex items-center gap-1.5 rounded-full border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5 font-mono text-[10px] transition-colors duration-300 hover:border-brand/30 hover:bg-brand/[0.06]"
            >
              <Wallet className="hidden size-3 text-brand-soft sm:block" />
              <span
                className={cn(
                  "tabular-nums",
                  billing === null
                    ? "text-muted-foreground/40"
                    : billing.balanceMicros <= 0
                      ? "text-amber-200"
                      : "text-foreground/80",
                )}
              >
                {billing === null
                  ? "…"
                  : billing.balanceMicros % 1_000_000 === 0
                    ? `$${(billing.balanceMicros / 1_000_000).toFixed(2)}`
                    : `$${(billing.balanceMicros / 1_000_000).toFixed(4)}`}
              </span>
            </button>
            <div
              title="estimated cost for everything in this browser"
              className="flex items-center gap-1.5 rounded-full border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5 font-mono text-[10px] transition-colors duration-300 hover:border-white/[0.12]"
            >
              <span
                className={cn(
                  "size-1.5 rounded-full transition-all duration-500",
                  cost > 0 ? "bg-mint shadow-[0_0_8px_rgba(74,222,128,0.6)]" : "bg-white/15",
                )}
              />
              <span className="hidden text-muted-foreground/45 sm:inline">cost</span>
              <span className="text-mint">
                <AnimatedUsd value={cost} />
              </span>
            </div>
          </div>
        </header>

        <main className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={scrollRef}
            onScroll={onScroll}
            className="scrollbar-thin min-h-0 flex-1 overflow-y-auto"
          >
            {messages.length === 0 ? (
              <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 sm:px-6">
                <EmptyState mode={currentMode} onPick={(prompt) => void send(prompt)} />
              </div>
            ) : (
              <div className="mx-auto w-full max-w-3xl space-y-8 px-4 py-8 sm:px-6">
                <AnimatePresence initial={false}>
                  {messages.map((message) => (
                    <Message
                      key={message.id}
                      message={message}
                      streaming={Boolean(message.streaming)}
                    />
                  ))}
                </AnimatePresence>
              </div>
            )}
          </div>

          <AnimatePresence>
            {showJump && (
              <motion.button
                type="button"
                initial={{ opacity: 0, y: 8, scale: 0.9 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.9 }}
                onClick={scrollToBottom}
                aria-label="scroll to bottom"
                className="absolute bottom-36 left-1/2 z-20 -translate-x-1/2 rounded-full border border-white/[0.09] bg-[#111116]/90 p-2 text-muted-foreground shadow-xl backdrop-blur transition-colors hover:text-foreground"
              >
                <ArrowDown className="size-4" />
              </motion.button>
            )}
          </AnimatePresence>

          <div className="mx-auto w-full max-w-3xl shrink-0 px-4 pb-4 sm:px-6">
            <AnimatePresence>
              {error && (
                <motion.div
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 6 }}
                  className="mb-2 flex items-start gap-2.5 rounded-xl border border-red-500/20 bg-red-500/[0.06] px-3.5 py-2.5 text-[12px] leading-5 text-red-300"
                >
                  <p className="flex-1">{error}</p>
                  <button
                    type="button"
                    onClick={() => setError(null)}
                    aria-label="dismiss error"
                    className="mt-0.5 text-red-300/60 transition-colors hover:text-red-200"
                  >
                    <X className="size-3.5" />
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            <Composer
              mode={currentMode}
              value={input}
              onChange={setInput}
              onSend={() => void send()}
              onStop={abortCurrent}
              busy={busy}
              placeholder={config.placeholder}
              sendLabel={config.sendLabel}
              providers={caps?.providers ?? []}
              selection={selection}
              onSelectionChange={setSelection}
              aspectRatio={aspectRatio}
              onAspectRatioChange={setAspectRatio}
              voices={caps?.audio.voices ?? []}
              voice={voice}
              onVoiceChange={setVoice}
              demoHint={demoHint}
            />
            <p className="mt-2 text-center text-[10px] text-muted-foreground/35">{footerHint}</p>
          </div>
        </main>
      </div>

      <CreditsDialog
        open={creditsOpen}
        onClose={() => setCreditsOpen(false)}
        billing={billing}
        onRefresh={refreshBilling}
      />
    </div>
  );
}
