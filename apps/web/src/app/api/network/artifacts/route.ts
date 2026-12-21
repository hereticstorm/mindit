import { NextResponse } from "next/server";
import { errorResponse, network, readBody, str } from "@/lib/api-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readBody(request);
    const action = str(body, "action");
    const net = network();

    if (action === "verify") {
      const result = await net.vault.verify(str(body, "cid"));
      return NextResponse.json({ ok: true, result });
    }

    throw new Error(`unknown action: ${action}`);
  } catch (error) {
    return errorResponse(error);
  }
}
