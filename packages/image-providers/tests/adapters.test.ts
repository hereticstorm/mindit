import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CloudflareImageProvider,
  HuggingFaceImageProvider,
  PollinationsImageProvider,
} from "../src";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CloudflareImageProvider", () => {
  it("posts the prompt and decodes result.image", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ success: true, result: { image: "aGVsbG8=" } }), {
          status: 200,
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const provider = new CloudflareImageProvider({ accountId: "acc", apiToken: "tok" });
    const result = await provider.generate({ prompt: "a koi", aspectRatio: "16:9" });

    expect(result.provider).toBe("cloudflare");
    expect(result.images[0]?.url).toBe("data:image/jpeg;base64,aGVsbG8=");

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/accounts/acc/ai/run/@cf/black-forest-labs/flux-1-schnell");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect(JSON.parse(init.body as string)).toMatchObject({ prompt: "a koi", steps: 4 });
  });

  it("throws with the cloudflare error message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ success: false, errors: [{ message: "nope" }] }), {
          status: 200,
        }),
      ),
    );

    await expect(
      new CloudflareImageProvider({ accountId: "acc", apiToken: "tok" }).generate({
        prompt: "a koi",
      }),
    ).rejects.toThrow("nope");
  });
});

describe("PollinationsImageProvider", () => {
  it("fetches image bytes keyless and returns a data url", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await new PollinationsImageProvider().generate({
      prompt: "a neon koi",
      aspectRatio: "16:9",
    });

    expect(result.provider).toBe("pollinations");
    expect(result.images[0]).toMatchObject({ mimeType: "image/jpeg", width: 1344, height: 768 });
    expect(result.images[0]?.url).toBe(`data:image/jpeg;base64,${Buffer.from([1, 2, 3]).toString("base64")}`);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("https://image.pollinations.ai/prompt/a%20neon%20koi?");
    expect(url).toContain("width=1344");
    expect(init.headers).toBeUndefined();
  });

  it("surfaces non-2xx as an ImageProviderError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("busy", { status: 429 })));

    await expect(
      new PollinationsImageProvider().generate({ prompt: "a koi" }),
    ).rejects.toThrow("pollinations returned 429");
  });
});

describe("HuggingFaceImageProvider", () => {
  it("decodes b64_json from the router", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ data: [{ b64_json: "aGVsbG8=" }] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await new HuggingFaceImageProvider({ apiToken: "hf_test" }).generate({
      prompt: "a koi",
    });

    expect(result.images[0]?.url).toBe("data:image/png;base64,aGVsbG8=");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://router.huggingface.co/v1/images/generations");
    expect(JSON.parse(init.body as string)).toMatchObject({
      model: "black-forest-labs/FLUX.1-schnell",
      prompt: "a koi",
    });
  });
});
