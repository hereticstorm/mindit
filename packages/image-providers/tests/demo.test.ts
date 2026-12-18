import { describe, expect, it } from "vitest";
import { DemoImageProvider, dimensionsFor, ImageProviderError } from "../src";

describe("DemoImageProvider", () => {
  it("returns a deterministic svg data url that includes the prompt", async () => {
    const provider = new DemoImageProvider();
    const first = await provider.generate({ prompt: "a neon koi fish" });
    const second = await provider.generate({ prompt: "a neon koi fish" });
    const other = await provider.generate({ prompt: "a tiny robot barista" });

    expect(first.provider).toBe("demo");
    expect(first.images).toHaveLength(1);
    const image = first.images[0]!;
    expect(image.mimeType).toBe("image/svg+xml");
    expect(image.url.startsWith("data:image/svg+xml;base64,")).toBe(true);
    expect(image.url).toBe(second.images[0]!.url);
    expect(image.url).not.toBe(other.images[0]!.url);

    const svg = Buffer.from(image.url.split(",")[1]!, "base64").toString("utf8");
    expect(svg).toContain("<svg");
    expect(svg).toContain("a neon koi fish");
  });
});

describe("dimensionsFor", () => {
  it("maps aspect ratios to pixel sizes", () => {
    expect(dimensionsFor("1:1")).toEqual({ width: 1024, height: 1024 });
    expect(dimensionsFor("16:9")).toEqual({ width: 1344, height: 768 });
    expect(dimensionsFor("9:16")).toEqual({ width: 768, height: 1344 });
  });
});

describe("ImageProviderError", () => {
  it("carries provider and status", () => {
    const error = new ImageProviderError("nope", "fal", 401);
    expect(error.provider).toBe("fal");
    expect(error.status).toBe(401);
  });
});
