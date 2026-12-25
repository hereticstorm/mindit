import { NextResponse } from "next/server";
import { getNetwork } from "@/lib/network";
import { redactSnapshot } from "@/lib/redact";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json(redactSnapshot(await getNetwork().snapshot()));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "could not load network state" },
      { status: 500 },
    );
  }
}
