import {
  AudioProviderError,
  type AudioProvider,
  type AudioRequest,
  type AudioResult,
  type AudioVoice,
} from "../types";

export interface ElevenLabsOptions {
  apiKey: string;
  model?: string;
  baseUrl?: string;
}

const VOICES: Array<AudioVoice & { id: string }> = [
  { id: "21m00Tcm4TlvDq8ikWAM", label: "rachel" },
  { id: "29vD33N1CtxCmqQRPOHJ", label: "drew" },
  { id: "EXAVITQu4vr4xnSDxMaL", label: "bella" },
  { id: "TxGEqnHWrfWFTfGW9XjX", label: "josh" },
];

export class ElevenLabsAudioProvider implements AudioProvider {
  readonly id = "elevenlabs";
  readonly name = "ElevenLabs";
  readonly voices: AudioVoice[] = VOICES;

  constructor(private readonly options: ElevenLabsOptions) {}

  async generate(request: AudioRequest): Promise<AudioResult> {
    const baseUrl = (this.options.baseUrl ?? "https://api.elevenlabs.io/v1").replace(/\/+$/, "");
    const voice = request.voice ?? VOICES[0]!.id;
    const voiceId = VOICES.find((item) => item.id === voice || item.label === voice)?.id ?? voice;

    const response = await fetch(`${baseUrl}/text-to-speech/${voiceId}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: {
        "xi-api-key": this.options.apiKey,
        "content-type": "application/json",
      },
      signal: request.signal,
      body: JSON.stringify({
        text: request.text,
        model_id: request.model ?? this.options.model ?? "eleven_multilingual_v2",
      }),
    });

    if (!response.ok) {
      throw new AudioProviderError(
        `elevenlabs returned ${response.status}`,
        this.id,
        response.status,
      );
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    return {
      audioBase64: buffer.toString("base64"),
      mimeType: "audio/mpeg",
      provider: this.id,
      voice: VOICES.find((item) => item.id === voiceId)?.label ?? voiceId,
    };
  }
}
