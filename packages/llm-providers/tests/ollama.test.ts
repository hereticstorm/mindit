import { afterEach, describe, expect, it, vi } from "vitest";
import { OllamaProvider } from "../src";
import { collect, streamOf } from "./helpers";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OllamaProvider", () => {
  it("streams ndjson chat chunks", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          streamOf(
            '{"message":{"content":"hi"},"done":false}\n',
            '{"message":{"content":" there"},"done":true,"done_reason":"stop","prompt_eval_count":5,"eval_count":2}\n',
          ),
          { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const events = await collect(new OllamaProvider().streamChat({ messages: [{ role: "user", content: "hi" }] }));

    expect(events).toEqual([
      { type: "text", text: "hi" },
      { type: "text", text: " there" },
      { type: "done", usage: { inputTokens: 5, outputTokens: 2 }, finishReason: "stop" },
    ]);

    const [url] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://localhost:11434/api/chat");
  });

  it("surfaces an ollama error payload", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response('{"error":"model not found"}\n', { status: 200 })),
    );

    await expect(
      collect(new OllamaProvider().streamChat({ messages: [{ role: "user", content: "hi" }] })),
    ).rejects.toThrow("model not found");
  });
});
