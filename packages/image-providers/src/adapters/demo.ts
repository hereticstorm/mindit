import type { ImageProvider, ImageRequest, ImageResult } from "../types";

function hash(text: string): number {
  let value = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

function mulberry32(seed: number) {
  let state = seed;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * zero-dependency placeholder backend. generates a deterministic gradient art
 * svg from the prompt so the image flow works offline with no api keys. set
 * MINDIT_IMAGE_PROVIDER=replicate|fal|together|comfyui for real images.
 */
export class DemoImageProvider implements ImageProvider {
  readonly id = "demo";
  readonly name = "Demo (offline)";

  async generate(request: ImageRequest): Promise<ImageResult> {
    const seed = hash(request.prompt);
    const random = mulberry32(seed);
    const palette = [
      ["#8b7cff", "#4ade80", "#0b0b14"],
      ["#ff7ab6", "#7c5cff", "#0b0b14"],
      ["#38bdf8", "#a78bfa", "#08101a"],
      ["#fbbf24", "#f472b6", "#100b14"],
      ["#34d399", "#60a5fa", "#07120f"],
    ][seed % 5]!;

    const blobs = Array.from({ length: 5 }, (_, index) => {
      const cx = Math.round(random() * 1200);
      const cy = Math.round(random() * 1200);
      const radius = Math.round(260 + random() * 420);
      const color = palette[index % 2 === 0 ? 0 : 1]!;
      return `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="${color}" opacity="${(0.45 + random() * 0.3).toFixed(2)}" filter="url(#blur)" />`;
    }).join("");

    const caption = escapeXml(request.prompt.slice(0, 90) + (request.prompt.length > 90 ? "…" : ""));

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1200 1200">
  <defs>
    <filter id="blur" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="130" /></filter>
    <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0.45" stop-color="${palette[2]}" stop-opacity="0" />
      <stop offset="1" stop-color="${palette[2]}" stop-opacity="0.92" />
    </linearGradient>
  </defs>
  <rect width="1200" height="1200" fill="${palette[2]}" />
  ${blobs}
  <rect width="1200" height="1200" fill="url(#fade)" />
  <text x="72" y="1090" fill="#ffffff" font-family="ui-sans-serif, system-ui, sans-serif" font-size="34" font-weight="600" opacity="0.92">${caption}</text>
  <text x="72" y="1136" fill="#ffffff" font-family="ui-monospace, monospace" font-size="20" opacity="0.5">mindit demo image · set an image provider for real output</text>
</svg>`;

    return {
      provider: this.id,
      images: [
        {
          url: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`,
          mimeType: "image/svg+xml",
          width: 1024,
          height: 1024,
        },
      ],
    };
  }
}
