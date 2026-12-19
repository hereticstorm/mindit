import {
  DemoAudioProvider,
  ElevenLabsAudioProvider,
  OpenAITTSAudioProvider,
  ReplicateAudioProvider,
  type AudioProvider,
} from "@mindit/audio-providers";

/**
 * picks the speech backend. if the requested provider has no key it falls back
 * to the offline demo chime so the flow still works end to end.
 */
export function getAudioProvider(): AudioProvider {
  const requested = process.env.MINDIT_AUDIO_PROVIDER ?? "demo";

  switch (requested) {
    case "elevenlabs":
      if (process.env.ELEVENLABS_API_KEY) {
        return new ElevenLabsAudioProvider({ apiKey: process.env.ELEVENLABS_API_KEY });
      }
      break;
    case "openai-tts":
    case "openai": {
      const apiKey = process.env.MINDIT_TTS_API_KEY ?? process.env.OPENAI_API_KEY;
      if (apiKey) {
        return new OpenAITTSAudioProvider({
          apiKey,
          baseUrl: process.env.MINDIT_TTS_BASE_URL,
          model: process.env.MINDIT_TTS_MODEL,
        });
      }
      break;
    }
    case "replicate":
      if (process.env.REPLICATE_API_TOKEN && process.env.MINDIT_REPLICATE_AUDIO_MODEL) {
        return new ReplicateAudioProvider({
          apiToken: process.env.REPLICATE_API_TOKEN,
          model: process.env.MINDIT_REPLICATE_AUDIO_MODEL,
          inputField: process.env.MINDIT_REPLICATE_AUDIO_INPUT_FIELD,
          voiceField: process.env.MINDIT_REPLICATE_AUDIO_VOICE_FIELD,
        });
      }
      break;
    default:
      break;
  }

  return new DemoAudioProvider();
}

export function isDemoAudioProvider(provider: AudioProvider): boolean {
  return provider.id === "demo";
}
