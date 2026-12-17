import { describe, expect, it } from "vitest";
import { parseNDJSON, parseSSE } from "../src";
import { collect, streamOf } from "./helpers";

describe("parseSSE", () => {
  it("parses events split across chunks with mixed line endings", async () => {
    const events = await collect(
      parseSSE(
        streamOf(
          'event: token\r\ndata: {"a":',
          '1}\r\n\r\n',
          "data: hello\n",
          "\ndata: [DONE]\n\n",
        ),
      ),
    );

    expect(events.map((event) => event.data)).toEqual(['{"a":1}', "hello", "[DONE]"]);
    expect(events[0]?.event).toBe("token");
  });

  it("ignores comments and empty events", async () => {
    const events = await collect(parseSSE(streamOf(": keep-alive\n\n", "data: ok\n\n")));
    expect(events).toEqual([{ event: undefined, data: "ok" }]);
  });
});

describe("parseNDJSON", () => {
  it("parses json lines split across chunks", async () => {
    const chunks = await collect(
      parseNDJSON(streamOf('{"a":1}\n{"b":', '2}\r\n{"c":3}')),
    );
    expect(chunks).toEqual([{ a: 1 }, { b: 2 }, { c: 3 }]);
  });
});
