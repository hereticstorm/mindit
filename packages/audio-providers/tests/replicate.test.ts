import { afterEach, describe, expect, it, vi } from "vitest";
import { ReplicateAudioProvider } from "../src";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ReplicateAudioProvider", () => {
  it("submits the prompt, polls once, and downloads the audio", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/predictions")) {
        return new Response(
          JSON.stringify({ status: "succeeded", output: "https://cdn.example/audio.mp3" }),
          { status: 201 },
        );
      }
      return new Response(new Uint8Array([9, 8, 7]), {
        status: 200,
        headers: { "content-type": "audio/mpeg" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const provider = new ReplicateAudioProvider({
      apiToken: "r8_test",
      model: "owner/tts",
    });
    const result = await provider.generate({ text: "hello", voice: "default" });

    expect(result.provider).toBe("replicate");
    expect(result.mimeType).toBe("audio/mpeg");
    expect(result.audioBase64).toBe(Buffer.from([9, 8, 7]).toString("base64"));

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.replicate.com/v1/models/owner/tts/predictions");
    expect(JSON.parse(init.body as string)).toEqual({ input: { text: "hello" } });
  });

  it("passes a custom voice field when a voice is chosen", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/predictions")) {
        return new Response(JSON.stringify({ status: "failed", error: "bad voice" }), {
          status: 201,
        });
      }
      return new Response("nope", { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      new ReplicateAudioProvider({
        apiToken: "r8_test",
        model: "owner/tts",
        voiceField: "voice_id",
      }).generate({ text: "hello", voice: "nova" }),
    ).rejects.toThrow("bad voice");

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ input: { text: "hello", voice_id: "nova" } });
  });
});
