export type Mode = "chat" | "image" | "audio" | "research";

export interface Source {
  title: string;
  url: string;
  snippet: string;
}

export interface ImageAttachment {
  url: string;
  mimeType: string;
  width?: number;
  height?: number;
}

export interface AudioAttachment {
  url: string;
  mimeType: string;
  voice?: string;
}

export interface UiMessage {
  id: string;
  role: "user" | "assistant";
  mode: Mode;
  content: string;
  model?: string;
  tokens?: number;
  costUsd?: number;
  images?: ImageAttachment[];
  audio?: AudioAttachment;
  sources?: Source[];
  status?: string;
  error?: string;
  /** true while text is still streaming in */
  streaming?: boolean;
  aspectRatio?: string;
  provider?: string;
  demo?: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  mode: Mode;
  messages: UiMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface ModelOption {
  id: string;
  label?: string;
}

export interface Provider {
  id: string;
  name: string;
  defaultModel: string;
  models: ModelOption[];
}

export interface AudioVoice {
  id: string;
  label: string;
}

export interface Capabilities {
  defaultProvider: string;
  providers: Provider[];
  image: { id: string; name: string; demo: boolean };
  audio: { id: string; name: string; demo: boolean; voices: AudioVoice[] };
}

export function titleFrom(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > 46 ? `${clean.slice(0, 46)}…` : clean || "new chat";
}
