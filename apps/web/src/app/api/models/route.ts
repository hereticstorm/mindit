import { NextResponse } from "next/server";
import { getAudioProvider, isDemoAudioProvider } from "@/lib/audio-provider";
import { getImageProvider, isDemoImageProvider } from "@/lib/image-provider";
import { buildRegistry, defaultProviderId } from "@/lib/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const registry = buildRegistry();
  const audio = getAudioProvider();
  const image = getImageProvider();

  return NextResponse.json({
    defaultProvider: defaultProviderId(),
    providers: registry.list(),
    image: { id: image.id, name: image.name, demo: isDemoImageProvider(image) },
    audio: {
      id: audio.id,
      name: audio.name,
      demo: isDemoAudioProvider(audio),
      voices: audio.voices,
    },
  });
}
