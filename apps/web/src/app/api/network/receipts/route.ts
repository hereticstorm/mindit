import { NextResponse } from "next/server";
import { errorResponse, network } from "@/lib/api-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Merkle inclusion proof for one usage receipt of a settled batch.
 *
 * GET /api/network/receipts?batchId=<id>&txId=<ledger tx id>
 *
 * Returns the canonical receipt, its leaf, sibling proof, the batch root, and —
 * when a Solana anchor cluster is configured — the on-chain SettlementBatch
 * root read back from the cluster (`anchor.rootMatches`). The proof can be
 * verified independently with verifyReceiptProof(receipt, proof) === root.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const batchId = url.searchParams.get("batchId")?.trim();
    const txId = url.searchParams.get("txId")?.trim() || undefined;
    if (!batchId) throw new Error("batchId is required");
    const proof = await network().receiptProof(batchId, txId);
    return NextResponse.json({ ok: true, ...proof });
  } catch (error) {
    return errorResponse(error);
  }
}
