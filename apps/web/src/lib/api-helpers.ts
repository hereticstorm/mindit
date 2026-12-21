import { NextResponse } from "next/server";
import { getNetwork } from "@/lib/network";
import type { ModelKind, RecordKind, TrainingMethod } from "@mindit/network";

export async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = (await request.json()) as unknown;
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch {
    // fallthrough
  }
  throw new Error("request body must be a json object");
}

export function str(body: Record<string, unknown>, key: string, required = true): string {
  const value = body[key];
  if (typeof value === "string" && value.trim().length > 0) return value.trim();
  if (required) throw new Error(`${key} is required`);
  return "";
}

export function num(body: Record<string, unknown>, key: string, fallback?: number): number {
  const value = body[key];
  if (value === undefined || value === null || value === "") {
    if (fallback !== undefined) return fallback;
    throw new Error(`${key} is required`);
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`${key} must be a number`);
  return parsed;
}

export function errorResponse(error: unknown, status = 400) {
  return NextResponse.json(
    { ok: false, error: error instanceof Error ? error.message : "request failed" },
    { status },
  );
}

export const MODEL_KINDS: ModelKind[] = ["base", "finetune", "adapter", "quantized", "rag"];
export const RECORD_KINDS: RecordKind[] = ["knowledge", "training_example", "eval_example", "research_note", "correction", "agent_trajectory"];
export const METHODS: TrainingMethod[] = ["tiny-lm", "lora", "qlora", "simulated"];

export function network() {
  return getNetwork();
}
