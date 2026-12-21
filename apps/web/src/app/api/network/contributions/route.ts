import { NextResponse } from "next/server";
import { errorResponse, network, readBody, str } from "@/lib/api-helpers";
import { CONTRIBUTION_KINDS, type ContributionKind } from "@mindit/network";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readBody(request);
    const action = str(body, "action");
    const net = network();

    if (action === "submit") {
      const kind = str(body, "kind") as ContributionKind;
      if (!CONTRIBUTION_KINDS.includes(kind)) throw new Error(`kind must be one of ${CONTRIBUTION_KINDS.join(", ")}`);
      const contribution = net.submitContribution({
        kind,
        content: str(body, "content"),
        author: str(body, "author"),
        license: str(body, "license", false) || undefined,
        provenance: str(body, "provenance", false) || undefined,
      });
      return NextResponse.json({ ok: true, contribution });
    }

    if (action === "validate") {
      return NextResponse.json({ ok: true, contribution: net.validateContribution(str(body, "id")) });
    }

    if (action === "review") {
      return NextResponse.json({
        ok: true,
        contribution: net.reviewContribution(str(body, "id"), {
          reviewer: str(body, "reviewer", false) || "you",
          notes: str(body, "notes", false) || undefined,
        }),
      });
    }

    if (action === "reject") {
      return NextResponse.json({
        ok: true,
        contribution: net.rejectContribution(str(body, "id"), {
          reviewer: str(body, "reviewer", false) || "you",
          reason: str(body, "reason"),
        }),
      });
    }

    if (action === "accept") {
      const result = await net.acceptContribution(str(body, "id"), {
        collectionId: str(body, "collectionId"),
        reviewer: str(body, "reviewer", false) || "you",
        note: str(body, "note", false) || undefined,
      });
      return NextResponse.json({ ok: true, ...result });
    }

    throw new Error(`unknown action: ${action}`);
  } catch (error) {
    return errorResponse(error);
  }
}
