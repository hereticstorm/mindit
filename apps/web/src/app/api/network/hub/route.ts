import { NextResponse } from "next/server";
import { errorResponse, network, readBody, str } from "@/lib/api-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(request: Request) {
  try {
    const body = await readBody(request);
    const action = str(body, "action");
    const net = network();

    if (action === "import") {
      const repoId = str(body, "repoId");
      const result = await net.importHuggingFaceModel({
        repoId,
        id: str(body, "id", false) || undefined,
        version: str(body, "version", false) || undefined,
      });
      return NextResponse.json({
        ok: true,
        model: result.model,
        commitment: result.commitment,
        info: {
          repoId: result.info.repoId,
          commitSha: result.info.commitSha,
          files: result.info.files.length,
          filesRoot: result.info.filesRoot,
          license: result.info.license,
          totalParameters: result.info.totalParameters,
          architecture: result.info.architecture,
        },
      });
    }

    if (action === "export") {
      const rawFiles = body.files;
      if (!Array.isArray(rawFiles) || rawFiles.length === 0) throw new Error("files must be a non-empty array of { path, cid }");
      const files = rawFiles.map((item) => {
        const record = item as Record<string, unknown>;
        if (typeof record.path !== "string" || typeof record.cid !== "string") throw new Error("each file needs path and cid");
        if (record.path.includes("..") || record.path.startsWith("/")) throw new Error("file path must be relative");
        return { path: record.path, cid: record.cid };
      });
      const result = await net.exportArtifactsToHuggingFace({
        repoId: str(body, "repoId"),
        files,
        message: str(body, "message", false) || undefined,
        private: body.private === true,
      });
      return NextResponse.json({ ok: true, ...result });
    }

    throw new Error(`unknown action: ${action}`);
  } catch (error) {
    return errorResponse(error);
  }
}
