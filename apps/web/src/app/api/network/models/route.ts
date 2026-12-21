import { NextResponse } from "next/server";
import { MODEL_KINDS, errorResponse, network, readBody, str } from "@/lib/api-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readBody(request);
    const action = str(body, "action");
    const net = network();

    if (action === "register_base") {
      const architecture = (body.architecture ?? { type: "tiny-lm", parameters: 0 }) as {
        type: string;
        parameters: number;
        contextLength?: number;
      };
      const result = await net.registerBaseModel({
        id: str(body, "id"),
        version: str(body, "version", false) || undefined,
        name: str(body, "name", false) || undefined,
        family: str(body, "family", false) || undefined,
        baseModel: str(body, "baseModel"),
        license: str(body, "license", false) || "Apache-2.0",
        quantization: str(body, "quantization", false) || "none",
        owner: str(body, "owner", false) || "mindit",
        architecture: {
          type: typeof architecture.type === "string" ? architecture.type : "tiny-lm",
          parameters: Number(architecture.parameters) || 0,
          contextLength: architecture.contextLength ? Number(architecture.contextLength) : undefined,
        },
        description: str(body, "description", false) || undefined,
      });
      return NextResponse.json({ ok: true, model: result.model, commitment: result.commitment });
    }

    if (action === "register_version") {
      const kind = str(body, "kind") as (typeof MODEL_KINDS)[number];
      if (!MODEL_KINDS.includes(kind)) throw new Error(`kind must be one of ${MODEL_KINDS.join(", ")}`);
      const result = net.registerModelVersion({
        id: str(body, "id"),
        version: str(body, "version", false) || undefined,
        kind,
        parentKey: str(body, "parentKey", false) || undefined,
        license: str(body, "license", false) || undefined,
        quantization: str(body, "quantization", false) || undefined,
        baseModel: str(body, "baseModel", false) || undefined,
        description: str(body, "description", false) || undefined,
        architecture: { type: "reference", parameters: 0 },
      });
      return NextResponse.json({ ok: true, model: result.model, commitment: result.commitment });
    }

    if (action === "verify") {
      const key = str(body, "key");
      const result = await net.verifyModel(key);
      return NextResponse.json({ ok: true, ...result });
    }

    throw new Error(`unknown action: ${action}`);
  } catch (error) {
    return errorResponse(error);
  }
}
