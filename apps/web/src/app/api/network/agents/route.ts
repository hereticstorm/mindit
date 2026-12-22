import { NextResponse } from "next/server";
import { errorResponse, network, num, readBody, str } from "@/lib/api-helpers";
import type { AgentTaskKind } from "@mindit/network";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readBody(request);
    const action = str(body, "action");
    const net = network();

    if (action === "register") {
      const agent = net.registerAgent({
        name: str(body, "name"),
        role: str(body, "role", false) || undefined,
        description: str(body, "description", false) || undefined,
        modelKey: str(body, "modelKey", false) || undefined,
        budgetUsd: num(body, "budgetUsd", 0.5),
        owner: str(body, "owner", false) || undefined,
      });
      return NextResponse.json({ ok: true, agent });
    }

    if (action === "task") {
      const kind = (str(body, "kind", false) || "maintenance") as AgentTaskKind;
      const result = net.runAgentTask(str(body, "agentId"), {
        kind,
        title: str(body, "title"),
        note: str(body, "note", false) || undefined,
        costMicros: body.costMicros !== undefined ? Math.round(Number(body.costMicros)) : undefined,
      });
      return NextResponse.json({ ok: true, ...result });
    }

    if (action === "dormant") {
      return NextResponse.json({ ok: true, agent: net.dormantAgent(str(body, "agentId"), str(body, "reason", false) || "manual") });
    }

    if (action === "reactivate") {
      return NextResponse.json({ ok: true, agent: net.reactivateAgent(str(body, "agentId")) });
    }

    throw new Error(`unknown action: ${action}`);
  } catch (error) {
    return errorResponse(error);
  }
}
