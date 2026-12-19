# @mindit/audio-providers

provider-agnostic text-to-speech for mindit.

| provider | key(s) | notes |
|---|---|---|
| `ElevenLabsAudioProvider` | `ELEVENLABS_API_KEY` | mp3 44.1k, voices rachel / drew / bella / josh |
| `OpenAITTSAudioProvider` | `MINDIT_TTS_API_KEY` | any `/audio/speech` endpoint, voices alloy → shimmer |
| `ReplicateAudioProvider` | `REPLICATE_API_TOKEN` + `MINDIT_REPLICATE_AUDIO_MODEL` | any replicate audio model that takes a text field |
| `DemoAudioProvider` | none | offline pentatonic chime generated from the prompt |

pick one with `MINDIT_AUDIO_PROVIDER`. when unset, the web app falls back to `demo`.
