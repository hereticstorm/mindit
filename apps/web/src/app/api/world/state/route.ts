import { NextResponse } from "next/server";
import { getNetwork } from "@/lib/network";
import { redactSnapshot } from "@/lib/redact";
import { buildWorldProjection } from "@/lib/world";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Rookery: real Mindit snapshot + world projection (islands, settlements, edges). */
export async function GET() {
  try {
    const snapshot = redactSnapshot(await getNetwork().snapshot());
    return NextResponse.json({ ...snapshot, world: buildWorldProjection(snapshot) });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "could not load world state" },
      { status: 500 },
    );
  }
}
