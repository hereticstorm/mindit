import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runDemo } from "../packages/network/src/index";

async function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const root = resolve(here, "..");
  const args = process.argv.slice(2);
  const dataDirFlag = args.find((arg) => arg.startsWith("--data-dir="));
  const dataDir = dataDirFlag
    ? resolve(dataDirFlag.split("=")[1]!)
    : (process.env.MINDIT_DATA_DIR ?? join(root, ".mindit"));
  const fresh = args.includes("--fresh");

  const report = await runDemo({ dataDir, reset: fresh });

  console.log("mindit living model network · demo journey\n");
  for (const [index, step] of report.steps.entries()) {
    console.log(`${String(index + 1).padStart(2, "0")}. ${step}`);
  }

  const usd = (micros: number) => `$${(micros / 1_000_000).toFixed(6)}`;
  console.log("\nsummary");
  console.log(
    JSON.stringify(
      {
        dataDir: report.dataDir,
        baseModel: report.baseModelKey,
        adaptedModel: report.adaptedModelKey,
        training: {
          simulated: report.trainingSimulated,
          improved: report.training.improved,
          before: report.training.before,
          after: report.training.after,
          durationMs: report.training.durationMs,
        },
        verification: report.verification,
        datasetVersions: report.datasetVersions,
        contribution: {
          id: report.contributionId,
          status: report.contributionStatus,
          simulatedReward: usd(report.simulatedRewardMicros),
        },
        simulatedAccounting: {
          usage: usd(report.ledger.usageMicros),
          creatorShare: usd(report.ledger.creatorMicros),
          treasuryShare: usd(report.ledger.treasuryMicros),
          contributorBalance: usd(report.ledger.contributorBalanceMicros),
          settlementBatch: report.ledger.settlementBatchId,
          settlementHash: report.ledger.settlementHash,
        },
        stats: report.snapshot.stats,
      },
      null,
      2,
    ),
  );
  console.log("\nopen the network lab at /network after starting the web app to explore this state.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
