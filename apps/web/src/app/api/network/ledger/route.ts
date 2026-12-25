import { NextResponse } from "next/server";
import { errorResponse, network, num, readBody, str } from "@/lib/api-helpers";
import { labWriteBlocked } from "@/lib/lab-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const blocked = labWriteBlocked();
  if (blocked) return blocked;
  try {
    const body = await readBody(request);
    const action = str(body, "action");
    const net = network();

    if (action === "usage") {
      const amountMicros = Math.round(num(body, "amountUsd") * 1_000_000);
      const idempotencyKey = str(body, "idempotencyKey", false) || `ui:usage:${crypto.randomUUID()}`;
      const result = net.recordSimulatedUsage({
        userId: str(body, "userId"),
        modelKey: str(body, "modelKey", false) || undefined,
        amountMicros,
        idempotencyKey,
        ref: "network-lab",
      });
      return NextResponse.json({ ok: true, replayed: result.replayed, transaction: result.transaction });
    }

    if (action === "topup") {
      const amountMicros = Math.round(num(body, "amountUsd") * 1_000_000);
      const idempotencyKey = str(body, "idempotencyKey", false) || `ui:topup:${crypto.randomUUID()}`;
      const result = net.topUp(str(body, "userId"), amountMicros, idempotencyKey);
      return NextResponse.json({ ok: true, replayed: result.replayed, transaction: result.transaction });
    }

    if (action === "settle") {
      const result = net.settle(str(body, "batchId"));
      return NextResponse.json({ ok: true, ...result });
    }

    throw new Error(`unknown action: ${action}`);
  } catch (error) {
    return errorResponse(error);
  }
}
