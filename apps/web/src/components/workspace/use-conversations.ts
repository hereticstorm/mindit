"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Conversation, Mode, UiMessage } from "./types";
import { titleFrom } from "./types";

const STORAGE_KEY = "mindit.conversations.v1";
const ACTIVE_KEY = "mindit.active.v1";

function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function loadConversations(): Conversation[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    // drop anything mid-stream from a previous session
    return (parsed as Conversation[]).map((conversation) => ({
      ...conversation,
      messages: conversation.messages.map((message) => ({
        ...message,
        streaming: false,
        status: undefined,
      })),
    }));
  } catch {
    return [];
  }
}

export function useConversations() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveIdState] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const loaded = loadConversations();
    setConversations(loaded);
    try {
      const saved = localStorage.getItem(ACTIVE_KEY);
      if (saved && loaded.some((conversation) => conversation.id === saved)) {
        setActiveIdState(saved);
      }
    } catch {
      // ignore
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations));
      } catch {
        // quota exceeded: drop the oldest conversations and retry once
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations.slice(0, 10)));
        } catch {
          // give up quietly
        }
      }
    }, 250);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [conversations, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      if (activeId) localStorage.setItem(ACTIVE_KEY, activeId);
      else localStorage.removeItem(ACTIVE_KEY);
    } catch {
      // ignore
    }
  }, [activeId, hydrated]);

  const setActiveId = useCallback((id: string | null) => setActiveIdState(id), []);

  const createConversation = useCallback((mode: Mode): Conversation => {
    const now = Date.now();
    const conversation: Conversation = {
      id: newId(),
      title: "new chat",
      mode,
      messages: [],
      createdAt: now,
      updatedAt: now,
    };
    setConversations((previous) => [conversation, ...previous]);
    setActiveIdState(conversation.id);
    return conversation;
  }, []);

  const deleteConversation = useCallback((id: string) => {
    setConversations((previous) => previous.filter((conversation) => conversation.id !== id));
    setActiveIdState((current) => (current === id ? null : current));
  }, []);

  const appendMessage = useCallback((conversationId: string, message: UiMessage) => {
    setConversations((previous) =>
      previous.map((conversation) =>
        conversation.id === conversationId
          ? {
              ...conversation,
              title:
                conversation.messages.length === 0 && message.role === "user"
                  ? titleFrom(message.content)
                  : conversation.title,
              messages: [...conversation.messages, message],
              updatedAt: Date.now(),
            }
          : conversation,
      ),
    );
  }, []);

  const updateMessage = useCallback(
    (
      conversationId: string,
      messageId: string,
      updater: (message: UiMessage) => UiMessage,
    ) => {
      setConversations((previous) =>
        previous.map((conversation) =>
          conversation.id === conversationId
            ? {
                ...conversation,
                messages: conversation.messages.map((message) =>
                  message.id === messageId ? updater(message) : message,
                ),
                updatedAt: Date.now(),
              }
            : conversation,
        ),
      );
    },
    [],
  );

  const active = conversations.find((conversation) => conversation.id === activeId) ?? null;

  return {
    conversations,
    active,
    activeId,
    hydrated,
    setActiveId,
    createConversation,
    deleteConversation,
    appendMessage,
    updateMessage,
  };
}

export { newId as createMessageId };
