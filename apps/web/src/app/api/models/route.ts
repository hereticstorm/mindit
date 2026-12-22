import { NextResponse } from "next/server";
import { getAudioProvider, isDemoAudioProvider } from "@/lib/audio-provider";
import { getImageProvider, isDemoImageProvider } from "@/lib/image-provider";
import { getNetwork } from "@/lib/network";
import { buildRegistry, defaultProviderId } from "@/lib/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const registry = buildRegistry();
  const audio = getAudioProvider();
  const image = getImageProvider();

  // model versions served through a local LoRA inference server appear as a "lora" provider.
  // the model id is the registered modelKey, which is what carries creator attribution.
  const running = getNetwork()
    .inferenceServers()
    .filter((server) => server.status === "running");

  const providers = registry.list().map((provider) => ({ ...provider, defaultModel: provider.defaultModel }));
  if (running.length > 0) {
    providers.push({
      id: "lora",
      name: "LoRA (local)",
      defaultModel: running[0]!.modelKey,
      models: running.map((server) => ({ id: server.modelKey, label: server.modelKey })),
    });
  }

  return NextResponse.json({
    defaultProvider: running.length > 0 ? "lora" : defaultProviderId(),
    providers,
    image: { id: image.id, name: image.name, demo: isDemoImageProvider(image) },
    audio: {
      id: audio.id,
      name: audio.name,
      demo: isDemoAudioProvider(audio),
      voices: audio.voices,
    },
  });
}
