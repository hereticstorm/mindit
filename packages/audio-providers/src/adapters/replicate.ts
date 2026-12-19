import {
  AudioProviderError,
  type AudioProvider,
  type AudioRequest,
  type AudioResult,
  type AudioVoice,
} from "../types";

export interface ReplicateAudioOptions {
  apiToken: string;
  /** replicate model slug that accepts text and returns an audio file, e.g. owner/name */
  model: string;
  /** input field name for the script. defaults to "text" */
  inputField?: string;
  /** optional field to pass the voice. defaults to "voice" */
  voiceField?: string;
  baseUrl?: string;
}

const DEFAULT_VOICE: AudioVoice = { id: "default", label: "default" };

interface ReplicatePrediction {
  status?: string;
  output?: unknown;
  error?: string;
  urls?: { get?: string };
}

/**
 * text-to-speech through any replicate audio model. useful for music, voice
 * cloning or models not covered by elevenlabs / openai tts.
 */
export class ReplicateAudioProvider implements AudioProvider {
  readonly id = "replicate";
  readonly name = "Replicate audio";
  readonly voices: AudioVoice[] = [DEFAULT_VOICE];

  constructor(private readonly options: ReplicateAudioOptions) {}

  async generate(request: AudioRequest): Promise<AudioResult> {
    const baseUrl = (this.options.baseUrl ?? "https://api.replicate.com/v1").replace(/\/+$/, "");
    const input: Record<string, unknown> = {
      [this.options.inputField ?? "text"]: request.text,
    };
    if (request.voice && request.voice !== "default") {
      input[this.options.voiceField ?? "voice"] = request.voice;
    }

    const response = await fetch(`${baseUrl}/models/${this.options.model}/predictions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.options.apiToken}`,
        "content-type": "application/json",
        prefer: "wait=60",
      },
      signal: request.signal,
      body: JSON.stringify({ input }),
    });

    if (!response.ok) {
      throw new AudioProviderError(
        `replicate returned ${response.status}`,
        this.id,
        response.status,
      );
    }

    let prediction = (await response.json()) as ReplicatePrediction;
    const deadline = Date.now() + 90_000;
    while (
      prediction.status &&
      !["succeeded", "failed", "canceled"].includes(prediction.status) &&
      prediction.urls?.get &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const poll = await fetch(prediction.urls.get, {
        headers: { authorization: `Bearer ${this.options.apiToken}` },
        signal: request.signal,
      });
      if (!poll.ok) break;
      prediction = (await poll.json()) as ReplicatePrediction;
    }

    if (prediction.status !== "succeeded") {
      throw new AudioProviderError(
        prediction.error ?? `replicate prediction ${prediction.status ?? "failed"}`,
        this.id,
      );
    }

    const outputUrl = Array.isArray(prediction.output)
      ? prediction.output.find((item): item is string => typeof item === "string")
      : typeof prediction.output === "string"
        ? prediction.output
        : undefined;

    if (!outputUrl) throw new AudioProviderError("replicate returned no audio", this.id);

    const file = await fetch(outputUrl, { signal: request.signal });
    if (!file.ok) throw new AudioProviderError("could not download replicate audio", this.id);
    const mimeType = (file.headers.get("content-type") ?? "audio/mpeg").split(";")[0]!.trim();
    const buffer = Buffer.from(await file.arrayBuffer());

    return {
      audioBase64: buffer.toString("base64"),
      mimeType: mimeType.startsWith("audio/") ? mimeType : "audio/mpeg",
      provider: this.id,
      voice: request.voice ?? "default",
    };
  }
}
