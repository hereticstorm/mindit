import { NextResponse } from "next/server";
import { METHODS, errorResponse, network, num, readBody, str } from "@/lib/api-helpers";
import type { TrainingMethod } from "@mindit/network";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(request: Request) {
  try {
    const body = await readBody(request);
    const action = str(body, "action");
    const net = network();

    if (action === "create") {
      const method = str(body, "method") as TrainingMethod;
      if (!METHODS.includes(method)) throw new Error(`method must be one of ${METHODS.join(", ")}`);
      const rawHyper = (body.hyperparameters ?? {}) as Record<string, unknown>;
      const hyperparameters: Record<string, number> = {};
      for (const key of ["epochs", "learningRate", "rank", "alpha", "context", "embedDim", "hiddenDim"]) {
        if (rawHyper[key] !== undefined && rawHyper[key] !== "" && Number.isFinite(Number(rawHyper[key]))) {
          hyperparameters[key] = Number(rawHyper[key]);
        }
      }
      const maxBudgetUsd = num(body, "maxBudgetUsd", 0.01);
      const spec = net.createExperiment({
        name: str(body, "name"),
        baseModelKey: str(body, "baseModelKey"),
        collectionId: str(body, "collectionId"),
        datasetVersionId: str(body, "datasetVersionId"),
        method,
        hyperparameters,
        maxBudgetMicros: Math.round(maxBudgetUsd * 1_000_000),
        seed: Math.round(num(body, "seed", 42)),
        createdBy: str(body, "createdBy", false) || "you",
      });
      return NextResponse.json({ ok: true, spec });
    }

    if (action === "run") {
      const run = await net.runExperiment(str(body, "specId"));
      return NextResponse.json({ ok: true, run });
    }

    throw new Error(`unknown action: ${action}`);
  } catch (error) {
    return errorResponse(error);
  }
}
