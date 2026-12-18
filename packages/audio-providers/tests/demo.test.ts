import { describe, expect, it } from "vitest";
import { DemoAudioProvider, encodeWav } from "../src";

describe("encodeWav", () => {
  it("writes a valid 44-byte pcm header", () => {
    const wav = encodeWav(new Float32Array([0, 0.5, -0.5, 1]), 22_050);
    expect(wav.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(wav.subarray(8, 12).toString("ascii")).toBe("WAVE");
    expect(wav.subarray(12, 16).toString("ascii")).toBe("fmt ");
    expect(wav.readUInt32LE(24)).toBe(22_050);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.length).toBe(44 + 4 * 2);
    expect(wav.subarray(36, 40).toString("ascii")).toBe("data");
  });
});

describe("DemoAudioProvider", () => {
  it("returns a deterministic wav data payload", async () => {
    const provider = new DemoAudioProvider();
    const first = await provider.generate({ text: "welcome to mindit" });
    const second = await provider.generate({ text: "welcome to mindit" });
    const other = await provider.generate({ text: "something else" });

    expect(first.provider).toBe("demo");
    expect(first.mimeType).toBe("audio/wav");
    expect(first.audioBase64).toBe(second.audioBase64);
    expect(first.audioBase64).not.toBe(other.audioBase64);

    const wav = Buffer.from(first.audioBase64, "base64");
    expect(wav.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(wav.length).toBeGreaterThan(1000);
  });

  it("exposes a chime voice", () => {
    expect(new DemoAudioProvider().voices.map((voice) => voice.id)).toEqual(["chime"]);
  });
});
