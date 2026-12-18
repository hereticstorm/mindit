# @mindit/audio-providers

provider-agnostic text-to-speech for mindit.

- `ElevenLabsAudioProvider` - `ELEVENLABS_API_KEY`
- `OpenAITTSAudioProvider` - any `/audio/speech` endpoint (`MINDIT_TTS_BASE_URL`, `MINDIT_TTS_API_KEY`, `MINDIT_TTS_MODEL`)
- `DemoAudioProvider` - offline pentatonic chime generated from the prompt

pick one with `MINDIT_AUDIO_PROVIDER`. when unset, the web app falls back to `demo`.
