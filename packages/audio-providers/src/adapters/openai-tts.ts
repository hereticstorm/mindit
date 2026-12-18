import {
  AudioProviderError,
  type AudioProvider,
  type AudioRequest,
  type AudioResult,
  type AudioVoice,
} from "../types";

export interface OpenAITTSOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
}

const VOICES: AudioVoice[] = [
  { id: "alloy", label: "alloy" },
  { id: "echo", label: "echo" },
  { id: "fable", label: "fable" },
  { id: "onyx", label: "onyx" },
  { id: "nova", label: "nova" },
  { id: "shimmer", label: "shimmer" },
];

/** works with openai and any /audio/speech compatible endpoint (groq, local-tts, ...). */
export class OpenAITTSAudioProvider implements AudioProvider {
  readonly id = "openai-tts";
  readonly name = "OpenAI-compatible TTS";
  readonly voices = VOICES;

  constructor(private readonly options: OpenAITTSOptions) {}

  async generate(request: AudioRequest): Promise<AudioResult> {
    const baseUrl = (this.options.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
    const voice = request.voice ?? "alloy";

    const response = await fetch(`${baseUrl}/audio/speech`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.options.apiKey}`,
        "content-type": "application/json",
      },
      signal: request.signal,
      body: JSON.stringify({
        model: request.model ?? this.options.model ?? "tts-1",
        input: request.text,
        voice,
        response_format: "mp3",
      }),
    });

    if (!response.ok) {
      throw new AudioProviderError(`tts returned ${response.status}`, this.id, response.status);
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    return {
      audioBase64: buffer.toString("base64"),
      mimeType: "audio/mpeg",
      provider: this.id,
      voice,
    };
  }
}
