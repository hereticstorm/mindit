import { NextResponse } from "next/server";
import { buildRegistry, defaultProviderId } from "@/lib/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const registry = buildRegistry();
  return NextResponse.json({
    defaultProvider: defaultProviderId(),
    providers: registry.list(),
  });
}
