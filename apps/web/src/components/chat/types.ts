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

export interface ModelsResponse {
  defaultProvider: string;
  providers: Provider[];
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  model?: string;
  tokens?: number;
  costUsd?: number;
}
