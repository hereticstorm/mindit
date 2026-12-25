import { NextResponse } from "next/server";
import { getBilling } from "./billing";

/**
 * The Network Lab has simulation actions that move ledger balances without
 * payment: simulated top-ups (/api/network/ledger) and re-run demo
 * (/api/network/demo), which wipes the data dir. Once real USDC top-ups are
 * configured those actions would let anyone mint credit or erase balances, so
 * they are locked unless the operator explicitly opts in with
 * MINDIT_LAB_WRITES=true. MINDIT_LAB_WRITES=false locks them even in demo mode.
 */
export function labWriteBlocked(): NextResponse | null {
  const setting = process.env.MINDIT_LAB_WRITES;
  const locked = setting === "false" || (setting !== "true" && getBilling() !== null);
  if (!locked) return null;
  return NextResponse.json(
    {
      ok: false,
      code: "lab_read_only",
      error:
        setting === "false"
          ? "network lab writes are disabled (MINDIT_LAB_WRITES=false)."
          : "network lab simulation writes are read-only while USDC credits are enabled — set MINDIT_LAB_WRITES=true to unlock simulated lab actions.",
    },
    { status: 403 },
  );
}
