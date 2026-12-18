export interface AudioVoice {
  id: string;
  label: string;
}

export interface AudioRequest {
  text: string;
  voice?: string;
  model?: string;
  signal?: AbortSignal;
}

export interface AudioResult {
  /** base64 encoded audio, without the data: prefix */
  audioBase64: string;
  mimeType: string;
  provider: string;
  voice: string;
}

export interface AudioProvider {
  readonly id: string;
  readonly name: string;
  readonly voices: AudioVoice[];
  generate(request: AudioRequest): Promise<AudioResult>;
}

export class AudioProviderError extends Error {
  constructor(
    message: string,
    readonly provider: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "AudioProviderError";
  }
}

export const MAX_AUDIO_CHARS = 3000;
