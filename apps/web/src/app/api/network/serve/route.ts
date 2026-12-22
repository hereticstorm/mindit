import { NextResponse } from "next/server";
import { errorResponse, network, readBody, str } from "@/lib/api-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** start / stop a local LoRA inference server (python/lora_server.py) for a registered adapter. */
export async function POST(request: Request) {
  try {
    const body = await readBody(request);
    const action = str(body, "action");
    const net = network();

    if (action === "start") {
      const modelKey = str(body, "modelKey");
      const startedAt = Date.now();
      const server = await net.startInferenceServer(modelKey);
      return NextResponse.json({ ok: true, server, loadMs: Date.now() - startedAt });
    }

    if (action === "stop") {
      const server = await net.stopInferenceServer(str(body, "modelKey"));
      return NextResponse.json({ ok: true, server });
    }

    throw new Error(`unknown action: ${action}`);
  } catch (error) {
    return errorResponse(error);
  }
}
