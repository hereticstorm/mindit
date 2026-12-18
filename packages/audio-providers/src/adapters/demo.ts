import type { AudioProvider, AudioRequest, AudioResult, AudioVoice } from "../types";

const SAMPLE_RATE = 22_050;

function hash(text: string): number {
  let value = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

function writeString(view: DataView, offset: number, text: string) {
  for (let index = 0; index < text.length; index += 1) {
    view.setUint8(offset + index, text.charCodeAt(index));
  }
}

/** encodes mono float samples as a 16-bit PCM wav. */
export function encodeWav(samples: Float32Array, sampleRate = SAMPLE_RATE): Buffer {
  const dataSize = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);

  writeString(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(view, 8, "WAVE");
  writeString(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, "data");
  view.setUint32(40, dataSize, true);

  for (let index = 0; index < samples.length; index += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[index] ?? 0));
    view.setInt16(44 + index * 2, Math.round(clamped * 32767), true);
  }
  return buffer;
}

// major pentatonic, so any sequence sounds pleasant.
const SCALE = [0, 2, 4, 7, 9, 12, 14, 16];

/**
 * offline placeholder backend. turns the prompt into a short pentatonic chime
 * wav so the audio flow works with no api keys. pick a real provider for speech.
 */
export class DemoAudioProvider implements AudioProvider {
  readonly id = "demo";
  readonly name = "Demo chime (offline)";
  readonly voices: AudioVoice[] = [{ id: "chime", label: "chime" }];

  async generate(request: AudioRequest): Promise<AudioResult> {
    const seed = hash(request.text);
    const notes = 6;
    const noteSeconds = 0.24;
    const total = Math.floor(SAMPLE_RATE * notes * noteSeconds);
    const samples = new Float32Array(total);
    const root = 261.63 * Math.pow(2, (seed % 12) / 12);

    for (let note = 0; note < notes; note += 1) {
      const degree = SCALE[(seed >> (note * 3)) % SCALE.length] ?? 0;
      const frequency = root * Math.pow(2, degree / 12);
      const start = Math.floor(note * noteSeconds * SAMPLE_RATE);
      const length = Math.floor(noteSeconds * 1.6 * SAMPLE_RATE);

      for (let index = 0; index < length && start + index < total; index += 1) {
        const time = index / SAMPLE_RATE;
        const attack = Math.min(1, time / 0.012);
        const decay = Math.exp(-time * 6.5);
        const wave =
          Math.sin(2 * Math.PI * frequency * time) * 0.6 +
          Math.sin(2 * Math.PI * frequency * 2 * time) * 0.15 +
          Math.sin(2 * Math.PI * frequency * 3 * time) * 0.05;
        samples[start + index] = (samples[start + index] ?? 0) + wave * attack * decay * 0.4;
      }
    }

    return {
      audioBase64: encodeWav(samples).toString("base64"),
      mimeType: "audio/wav",
      provider: this.id,
      voice: "chime",
    };
  }
}
