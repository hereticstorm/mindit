import { NextResponse } from "next/server";
import { labWriteBlocked } from "@/lib/lab-guard";
import { runNetworkDemo } from "@/lib/network";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** reset the local data dir and run the whole twelve-step demo journey. */
export async function POST() {
  const blocked = labWriteBlocked();
  if (blocked) return blocked;
  try {
    const report = await runNetworkDemo();
    return NextResponse.json({
      ok: true,
      steps: report.steps,
      adaptedModelKey: report.adaptedModelKey,
      training: {
        simulated: report.trainingSimulated,
        improved: report.training.improved,
        before: report.training.before,
        after: report.training.after,
        durationMs: report.training.durationMs,
      },
      contributionId: report.contributionId,
      datasetVersions: report.datasetVersions,
      ledger: report.ledger,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "demo failed" },
      { status: 500 },
    );
  }
}
