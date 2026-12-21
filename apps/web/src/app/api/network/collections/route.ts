import { NextResponse } from "next/server";
import { RECORD_KINDS, errorResponse, network, num, readBody, str } from "@/lib/api-helpers";
import type { ImportFormat, RecordKind } from "@mindit/network";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readBody(request);
    const action = str(body, "action");
    const net = network();

    if (action === "create") {
      const collection = net.createCollection({
        name: str(body, "name"),
        description: str(body, "description", false) || undefined,
        license: str(body, "license", false) || undefined,
        author: str(body, "author", false) || undefined,
      });
      return NextResponse.json({ ok: true, collection });
    }

    if (action === "import") {
      const format = str(body, "format") as ImportFormat;
      if (!["text", "markdown", "json", "jsonl"].includes(format)) throw new Error("format must be text, markdown, json or jsonl");
      const kind = (str(body, "kind", false) || "knowledge") as RecordKind;
      if (!RECORD_KINDS.includes(kind)) throw new Error("invalid record kind");
      const result = net.importKnowledge(str(body, "collectionId"), {
        format,
        content: str(body, "content"),
        kind,
        license: str(body, "license", false) || undefined,
        author: str(body, "author", false) || undefined,
        source: str(body, "source", false) || undefined,
        provenance: str(body, "provenance", false) || undefined,
      });
      return NextResponse.json({
        ok: true,
        added: result.added.map((record) => ({ id: record.id, contentHash: record.contentHash, kind: record.kind })),
        duplicates: result.duplicates,
        errors: result.errors,
      });
    }

    if (action === "version") {
      const version = await net.createDatasetVersion(str(body, "collectionId"), {
        note: str(body, "note", false) || undefined,
      });
      return NextResponse.json({ ok: true, version });
    }

    if (action === "edit_record") {
      const record = net.datasets.updateRecord(str(body, "collectionId"), str(body, "recordId"), {
        content: str(body, "content"),
        kind: body.kind ? (String(body.kind) as RecordKind) : undefined,
      });
      return NextResponse.json({ ok: true, record });
    }

    if (action === "delete_record") {
      net.datasets.deleteRecord(str(body, "collectionId"), str(body, "recordId"));
      return NextResponse.json({ ok: true });
    }

    if (action === "compare") {
      const from = str(body, "fromVersionId");
      const to = str(body, "toVersionId");
      const comparison = net.compareDatasetVersions(str(body, "collectionId"), from, to);
      return NextResponse.json({ ok: true, comparison });
    }

    throw new Error(`unknown action: ${action}`);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const collectionId = url.searchParams.get("collectionId");
    if (!collectionId) throw new Error("collectionId is required");
    const versionId = url.searchParams.get("versionId") || undefined;
    const jsonl = network().datasets.exportJsonl(collectionId, { versionId });
    void num;
    return new Response(`${jsonl}\n`, {
      headers: {
        "content-type": "application/x-ndjson; charset=utf-8",
        "content-disposition": `attachment; filename="mindit-${collectionId}${versionId ? `-${versionId}` : ""}.jsonl"`,
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
