import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenAICompatibleProvider } from "../src";
import { collect, streamOf } from "./helpers";

afterEach(() => {
  vi.unstubAllGlobals();
});

function provider() {
  return new OpenAICompatibleProvider({
    id: "example",
    name: "Example",
    baseUrl: "https://example.test/v1/",
    apiKey: "sk-test",
    defaultModel: "example-1",
  });
}

describe("OpenAICompatibleProvider", () => {
  it("streams text and usage", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          streamOf(
            'data: {"choices":[{"delta":{"content":"hel"}}]}\n\n',
            'data: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2}}\n\n',
            "data: [DONE]\n\n",
          ),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const events = await collect(provider().streamChat({ messages: [{ role: "user", content: "hi" }] }));

    expect(events).toEqual([
      { type: "text", text: "hel" },
      { type: "text", text: "lo" },
      { type: "done", usage: { inputTokens: 3, outputTokens: 2 }, finishReason: "stop" },
    ]);

    const call = fetchMock.mock.calls[0];
    expect(call).toBeDefined();
    const [url, init] = call as unknown as [string, RequestInit];
    expect(url).toBe("https://example.test/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer sk-test");
    expect(JSON.parse(init.body as string)).toMatchObject({
      model: "example-1",
      stream: true,
      stream_options: { include_usage: true },
    });
  });

  it("throws a provider error on non-2xx", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("bad key", { status: 401 })),
    );

    await expect(
      collect(provider().streamChat({ messages: [{ role: "user", content: "hi" }] })),
    ).rejects.toThrow("example returned 401");
  });
});
