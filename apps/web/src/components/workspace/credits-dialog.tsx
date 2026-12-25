"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  BadgeCheck,
  CircleAlert,
  Coins,
  ExternalLink,
  Loader2,
  RefreshCw,
  Wallet,
  X,
} from "lucide-react";
import { CopyButton } from "@/components/ui/copy-button";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import type { BillingIntent, BillingState } from "./types";

function formatCredit(micros: number): string {
  if (micros === 0 || micros % 1_000_000 === 0) return `$${(micros / 1_000_000).toFixed(2)}`;
  return `$${(micros / 1_000_000).toFixed(4)}`;
}

function formatUsdc(micros: number): string {
  const whole = Math.floor(micros / 1_000_000);
  const fraction = micros % 1_000_000;
  if (fraction === 0) return whole.toLocaleString("en-US");
  return `${whole.toLocaleString("en-US")}.${String(fraction).padStart(6, "0").replace(/0+$/, "")}`;
}

function shortSignature(signature: string): string {
  return `${signature.slice(0, 8)}…${signature.slice(-6)}`;
}

/**
 * "add credit" dialog: buy usage credit with USDC on Solana.
 *
 * When the server has USDC top-ups configured (treasury wallet + RPC + mint),
 * the user picks an amount, scans the Solana Pay QR (or opens the link with a
 * wallet) and the dialog polls GET /api/billing/intents/[id] until the server
 * has verified the transfer on-chain and credited the balance. When not
 * configured it explains what to set on the server instead.
 */
export function CreditsDialog({
  open,
  onClose,
  billing,
  onRefresh,
}: {
  open: boolean;
  onClose: () => void;
  billing: BillingState | null;
  onRefresh: () => Promise<void> | void;
}) {
  const reduce = useReducedMotion();
  const { toast } = useToast();
  const payments = billing?.payments;
  const paymentsEnabled = Boolean(payments?.enabled);

  const presets = paymentsEnabled
    ? (() => {
        const min = payments?.minUsd ?? 1;
        const max = payments?.maxUsd ?? 50;
        const wanted = [5, 10, 25].filter((amount) => amount >= min && amount <= max);
        if (wanted.length > 0) return wanted;
        return [Math.min(max, Math.max(min, min))];
      })()
    : [];

  const [amount, setAmount] = useState<string>("5");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ intent: BillingIntent; qrDataUrl: string | null } | null>(null);
  const [checking, setChecking] = useState(false);
  const proofRef = useRef<string | null>(null);

  // reset transient state whenever the dialog closes
  useEffect(() => {
    if (open) return;
    setError(null);
    setCreating(false);
    setPending(null);
  }, [open]);

  // pick a sensible default amount once config loads
  useEffect(() => {
    if (!paymentsEnabled || !presets.length) return;
    setAmount((current) => (current === "5" || !current ? String(presets[0]) : current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentsEnabled, payments?.minUsd, payments?.maxUsd]);

  // Escape closes
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const intentId = pending?.intent.id ?? null;
  const intentStatus = pending?.intent.status ?? null;

  // poll the server while a payment is pending; it checks Solana RPC on each call
  useEffect(() => {
    if (!open || !intentId || intentStatus !== "pending") return;
    let cancelled = false;
    const tick = async () => {
      try {
        const response = await fetch(`/api/billing/intents/${intentId}`, { cache: "no-store" });
        const payload = (await response.json()) as { ok?: boolean; intent?: BillingIntent; error?: string };
        if (cancelled || !payload?.ok || !payload.intent) return;
        const next = payload.intent;
        setPending((previous) => (previous && previous.intent.id === next.id ? { ...previous, intent: next } : previous));
        if (next.status === "paid" && proofRef.current !== next.id) {
          proofRef.current = next.id;
          toast(`credited ${formatUsdc(next.amountMicros)} USDC to your balance`, "success");
          void onRefresh();
        }
      } catch {
        // transient network error: keep polling
      }
    };
    const timer = window.setInterval(() => void tick(), 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [open, intentId, intentStatus, toast, onRefresh]);

  const createIntent = useCallback(async () => {
    setError(null);
    const usd = Number(amount);
    if (!Number.isFinite(usd) || usd <= 0) {
      setError("enter an amount to add");
      return;
    }
    setCreating(true);
    try {
      const response = await fetch("/api/billing/intents", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ amountUsd: usd }),
      });
      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        intent?: BillingIntent;
        qrDataUrl?: string | null;
        error?: string;
      } | null;
      if (!response.ok || !payload?.ok || !payload.intent) {
        throw new Error(payload?.error ?? `could not create payment (${response.status})`);
      }
      proofRef.current = null;
      setPending({ intent: payload.intent, qrDataUrl: payload.qrDataUrl ?? null });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "could not create payment");
    } finally {
      setCreating(false);
    }
  }, [amount]);

  const checkNow = useCallback(async () => {
    if (!pending) return;
    setChecking(true);
    try {
      const response = await fetch(`/api/billing/intents/${pending.intent.id}`, { cache: "no-store" });
      const payload = (await response.json()) as { ok?: boolean; intent?: BillingIntent; error?: string };
      if (payload?.ok && payload.intent) {
        setPending((previous) => (previous ? { ...previous, intent: payload.intent! } : previous));
        if (payload.intent.status === "paid" && proofRef.current !== payload.intent.id) {
          proofRef.current = payload.intent.id;
          toast(`credited ${formatUsdc(payload.intent.amountMicros)} USDC to your balance`, "success");
          void onRefresh();
        }
      } else if (payload?.error) {
        setError(payload.error);
      }
    } catch {
      setError("could not reach the server");
    } finally {
      setChecking(false);
    }
  }, [pending, toast, onRefresh]);

  const balanceMicros = billing?.balanceMicros ?? 0;
  const intent = pending?.intent ?? null;
  const recent = billing?.intents ?? [];

  // Mounted only while open: closing unmounts immediately (an AnimatePresence exit
  // here could stall and leave the modal stuck on screen), opening keeps the
  // spring enter animation.
  if (!open) return null;

  return (
    <motion.div
      initial={reduce ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      className="fixed inset-0 z-[85] flex items-end justify-center bg-black/65 p-3 backdrop-blur-sm sm:items-center sm:p-6"
      onClick={onClose}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="add credit"
        initial={reduce ? false : { opacity: 0, y: 16, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: "spring", stiffness: 460, damping: 36 }}
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-md overflow-hidden rounded-2xl border border-white/[0.09] bg-[#0b0b10] shadow-[0_40px_120px_-30px_rgba(0,0,0,1)]"
          >
            <div className="flex items-center gap-2.5 border-b border-white/[0.06] px-4 py-3.5">
              <span className="flex size-8 items-center justify-center rounded-xl border border-brand/25 bg-brand/10">
                <Coins className="size-4 text-brand" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-[14px] font-semibold tracking-tight">add credit</h2>
                <p className="truncate text-[11px] text-muted-foreground/55">
                  {paymentsEnabled
                    ? `pay with USDC on Solana${payments?.cluster ? ` · ${payments.cluster}` : ""}`
                    : "credit for chat, research, images and audio"}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="close"
                className="rounded-full p-1.5 text-muted-foreground transition-all hover:bg-white/[0.06] hover:text-foreground active:scale-90"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="max-h-[min(78dvh,640px)] space-y-4 overflow-y-auto p-4">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-3">
                <div>
                  <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground/45">current balance</p>
                  <p className="mt-0.5 font-mono text-2xl tracking-tight text-foreground/95 tabular-nums">
                    {billing ? formatCredit(balanceMicros) : "…"}
                  </p>
                </div>
                <div className="text-right text-[10.5px] leading-4 text-muted-foreground/55">
                  {paymentsEnabled ? (
                    <>
                      <p>1 USDC = $1 of usage credit</p>
                      <p className="text-muted-foreground/40">spent per request at cost + markup</p>
                    </>
                  ) : (
                    <>
                      <p>trial credit · simulated</p>
                      {billing && billing.trialCreditMicros > 0 && (
                        <p className="text-muted-foreground/40">new sessions get {formatCredit(billing.trialCreditMicros)}</p>
                      )}
                    </>
                  )}
                </div>
              </div>

              {!paymentsEnabled && (
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.015] p-3.5 text-[11.5px] leading-5 text-muted-foreground/70">
                  <p className="flex items-center gap-1.5 text-[12px] font-medium text-foreground/85">
                    <CircleAlert className="size-3.5 text-amber-200/80" /> USDC top-ups are not configured on this server
                  </p>
                  <p className="mt-1.5">
                    set these on the server and restart to accept real USDC credit:
                  </p>
                  <ul className="mt-1.5 space-y-0.5 font-mono text-[10px] text-muted-foreground/55">
                    <li>MINDIT_TREASURY_WALLET — your Solana wallet address</li>
                    <li>MINDIT_SOLANA_RPC_URL — devnet / mainnet RPC endpoint</li>
                    <li>MINDIT_USDC_MINT — USDC mint (6 decimals)</li>
                    <li>MINDIT_ENABLE_MAINNET=true — only when you really mean mainnet</li>
                  </ul>
                  <p className="mt-2 text-muted-foreground/50">
                    until then every new session gets a trial credit, and the simulated ledger lives in the network lab.
                  </p>
                </div>
              )}

              {paymentsEnabled && !intent && (
                <div className="space-y-3">
                  <div>
                    <p className="mb-1.5 font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground/45">amount</p>
                    <div className="flex flex-wrap gap-1.5">
                      {presets.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setAmount(String(preset))}
                          className={cn(
                            "h-8 rounded-full border px-3.5 font-mono text-[11px] transition-all active:scale-[0.97]",
                            Number(amount) === preset
                              ? "border-brand/40 bg-brand/15 text-foreground"
                              : "border-white/[0.08] bg-white/[0.02] text-muted-foreground/70 hover:border-white/[0.16] hover:text-foreground",
                          )}
                        >
                          ${preset}
                        </button>
                      ))}
                      <label className="flex h-8 items-center gap-1 rounded-full border border-white/[0.08] bg-black/30 px-3 font-mono text-[11px] text-muted-foreground/60 focus-within:border-brand/40">
                        $
                        <input
                          value={amount}
                          onChange={(event) => setAmount(event.target.value.replace(/[^0-9.]/g, ""))}
                          inputMode="decimal"
                          aria-label="custom USDC amount"
                          className="w-14 bg-transparent text-foreground outline-none"
                        />
                        <span className="text-muted-foreground/40">USDC</span>
                      </label>
                    </div>
                    <p className="mt-1.5 font-mono text-[9.5px] text-muted-foreground/40">
                      min {formatUsdc(Math.round((payments?.minUsd ?? 1) * 1_000_000))} · max{" "}
                      {formatUsdc(Math.round((payments?.maxUsd ?? 50) * 1_000_000))} USDC per payment
                    </p>
                  </div>
                  {error && <p className="animate-fade-in text-[11px] text-red-300/90">{error}</p>}
                  <button
                    type="button"
                    disabled={creating}
                    onClick={() => void createIntent()}
                    className="btn-sheen flex h-10 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#9b8dff] to-[#7c5cff] text-[12.5px] font-medium text-white shadow-[0_8px_30px_-8px_rgba(124,92,255,0.7)] transition hover:brightness-110 active:scale-[0.99] disabled:opacity-50"
                  >
                    {creating ? <Loader2 className="size-4 animate-spin" /> : <Wallet className="size-4" />}
                    pay with USDC
                  </button>
                  <p className="text-center text-[10.5px] leading-4 text-muted-foreground/45">
                    scan the QR with any Solana wallet (Phantom, Solflare, Backpack…) or open the link on mobile. credit lands
                    here as soon as the transfer confirms on-chain.
                  </p>
                </div>
              )}

              {paymentsEnabled && intent && (
                <div className="space-y-3">
                  {intent.status === "pending" && (
                    <>
                      <div className="flex flex-col items-center gap-3 rounded-xl border border-white/[0.07] bg-white/[0.015] p-4">
                        {pending?.qrDataUrl ? (
                          <img
                            src={pending.qrDataUrl}
                            alt="Solana Pay QR code"
                            width={208}
                            height={208}
                            className="size-52 rounded-xl bg-white p-2"
                          />
                        ) : (
                          <div className="flex size-52 items-center justify-center rounded-xl border border-dashed border-white/[0.1] text-[11px] text-muted-foreground/50">
                            QR unavailable — use the link below
                          </div>
                        )}
                        <p className="font-mono text-lg tracking-tight text-foreground/95 tabular-nums">
                          {formatUsdc(intent.amountMicros)} <span className="text-[11px] text-muted-foreground/50">USDC</span>
                        </p>
                        <div className="flex w-full flex-wrap items-center justify-center gap-1.5">
                          <a
                            href={intent.solanaPayUrl}
                            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-brand/30 bg-brand/10 px-3.5 text-[11px] text-brand-soft transition-colors hover:bg-brand/20"
                          >
                            <ExternalLink className="size-3" /> open in wallet
                          </a>
                          <CopyButton
                            value={intent.solanaPayUrl}
                            label="payment link"
                            toastMessage="payment link copied"
                            showLabel
                            className="h-8 rounded-full border border-white/[0.09] bg-white/[0.02] px-3.5 text-[11px] text-muted-foreground/75 hover:text-foreground"
                          />
                        </div>
                        <p className="break-all text-center font-mono text-[9px] leading-3.5 text-muted-foreground/35">
                          memo {intent.memo} · treasury {payments?.treasuryAta?.slice(0, 8)}…{payments?.treasuryAta?.slice(-4)}
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground/60">
                          <Loader2 className="size-3 animate-spin text-brand-soft" /> waiting for the USDC transfer… checking Solana
                        </p>
                        <button
                          type="button"
                          disabled={checking}
                          onClick={() => void checkNow()}
                          className="inline-flex h-7 items-center gap-1.5 rounded-full border border-white/[0.09] px-2.5 font-mono text-[9.5px] text-muted-foreground/70 transition-colors hover:border-brand/30 hover:text-foreground disabled:opacity-40"
                        >
                          <RefreshCw className={cn("size-3", checking && "animate-spin")} /> check now
                        </button>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setPending(null);
                            setError(null);
                          }}
                          className="text-[10.5px] text-muted-foreground/50 underline-offset-2 transition-colors hover:text-foreground hover:underline"
                        >
                          change amount
                        </button>
                        <span className="font-mono text-[9px] text-muted-foreground/35">
                          expires {new Date(intent.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                        </span>
                      </div>
                    </>
                  )}

                  {intent.status === "expired" && (
                    <div className="rounded-xl border border-amber-300/20 bg-amber-300/[0.05] p-3.5 text-[11.5px] leading-5 text-amber-100/85">
                      <p className="flex items-center gap-1.5 font-medium">
                        <CircleAlert className="size-3.5" /> payment window expired
                      </p>
                      <p className="mt-1 text-amber-100/60">
                        if you already sent the USDC it will still be credited when detected — otherwise start a new payment.
                      </p>
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={checking}
                          onClick={() => void checkNow()}
                          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.03] px-3 text-[11px] text-foreground/85 hover:border-brand/30 disabled:opacity-40"
                        >
                          <RefreshCw className={cn("size-3", checking && "animate-spin")} /> check again
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPending(null);
                            void createIntent();
                          }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-brand/30 bg-brand/10 px-3 text-[11px] text-brand-soft hover:bg-brand/20"
                        >
                          new payment
                        </button>
                      </div>
                    </div>
                  )}

                  {intent.status === "paid" && (
                    <div className="rounded-xl border border-mint/20 bg-mint/[0.05] p-3.5 text-[11.5px] leading-5 text-mint/90">
                      <p className="flex items-center gap-1.5 text-[12.5px] font-medium">
                        <BadgeCheck className="size-4" /> paid · {formatUsdc(intent.amountMicros)} USDC credited
                      </p>
                      {intent.paidSignature && (
                        <p className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-muted-foreground/55">
                          tx {shortSignature(intent.paidSignature)}
                          <CopyButton value={intent.paidSignature} label="transaction signature" toastMessage="transaction signature copied" className="size-4" />
                          {intent.explorerUrl && (
                            <a
                              href={intent.explorerUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-sky-200/85 underline-offset-2 hover:underline"
                            >
                              explorer <ExternalLink className="size-2.5" />
                            </a>
                          )}
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setPending(null);
                          setError(null);
                        }}
                        className="mt-2.5 inline-flex h-8 items-center rounded-full border border-white/[0.1] bg-white/[0.03] px-3 text-[11px] text-foreground/85 hover:border-brand/30"
                      >
                        add more credit
                      </button>
                    </div>
                  )}
                </div>
              )}

              {recent.length > 0 && (
                <div>
                  <p className="mb-1.5 font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground/45">recent top-ups</p>
                  <ul className="space-y-1">
                    {recent.slice(0, 4).map((item) => (
                      <li
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.05] bg-black/20 px-2.5 py-1.5 font-mono text-[10px] text-muted-foreground/60"
                      >
                        <span className={cn(item.status === "paid" ? "text-mint/85" : item.status === "expired" ? "text-amber-200/70" : "text-muted-foreground/55")}>
                          {item.status === "paid" ? "✓" : item.status === "expired" ? "✗" : "…"} {formatUsdc(item.amountMicros)} USDC
                        </span>
                        <span className="flex items-center gap-1.5 text-muted-foreground/40">
                          {new Date(item.createdAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                          {item.status === "paid" && item.explorerUrl && (
                            <a href={item.explorerUrl} target="_blank" rel="noreferrer" aria-label="view transaction" className="text-sky-200/70 hover:text-sky-200">
                              <ExternalLink className="size-3" />
                            </a>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <p className="border-t border-white/[0.05] pt-3 text-[10px] leading-4 text-muted-foreground/40">
                {paymentsEnabled
                  ? "top-ups are real USDC transfers to the treasury wallet, verified on-chain (Solana Pay reference + memo). usage is booked in the ledger at provider cost + markup; balances are not redeemable for USDC."
                  : "no real funds move in this mode. top-ups stay simulated."}
              </p>
            </div>
      </motion.div>
    </motion.div>
  );
}
