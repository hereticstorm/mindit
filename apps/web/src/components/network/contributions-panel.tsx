"use client";

import { useState } from "react";
import { BadgeCheck, Check, CircleCheck, CircleX, Inbox, Send, ShieldCheck } from "lucide-react";
import type { Contribution, NetworkSnapshot } from "@mindit/network";
import { CopyButton } from "@/components/ui/copy-button";
import { cn } from "@/lib/utils";

// kept local (not imported from @mindit/network) so the client bundle never
// pulls in the server-side node modules of the package.
const CONTRIBUTION_KINDS = [
  "research_note",
  "training_example",
  "agent_trajectory",
  "eval_example",
  "correction",
  "knowledge",
] as const;

const STATUS_TONE: Record<string, string> = {
  submitted: "border-sky-300/20 bg-sky-300/[0.06] text-sky-200/85",
  validated: "border-brand/25 bg-brand/10 text-brand-soft",
  reviewed: "border-amber-300/20 bg-amber-300/[0.06] text-amber-200/85",
  accepted: "border-mint/25 bg-mint/10 text-mint",
  rejected: "border-red-400/20 bg-red-400/[0.06] text-red-300/85",
};

export function ContributionsPanel({
  snapshot,
  act,
  busy,
}: {
  snapshot: NetworkSnapshot;
  act: (url: string, body: Record<string, unknown>) => Promise<unknown>;
  busy: string | null;
}) {
  const contributions = snapshot.contributions;
  const collections = snapshot.collections;
  const [kind, setKind] = useState<string>("training_example");
  const [author, setAuthor] = useState("you");
  const [license, setLicense] = useState("CC-BY-4.0");
  const [provenance, setProvenance] = useState("");
  const [content, setContent] = useState("");
  const [acceptInto, setAcceptInto] = useState(collections[0]?.id ?? "");
  const [notice, setNotice] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setNotice(null);
    try {
      await act("/api/network/contributions", {
        action: "submit",
        kind,
        author,
        license,
        provenance: provenance || undefined,
        content,
      });
      setContent("");
      setProvenance("");
      setNotice("submitted. run checks next — nothing is included until it is validated, reviewed and accepted.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "submit failed");
    }
  }

  async function run(body: Record<string, unknown>, label: string) {
    setNotice(null);
    try {
      await act("/api/network/contributions", body);
      setNotice(label);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "action failed");
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[380px_1fr]">
      <div className="space-y-4">
        <form onSubmit={submit} className="rounded-2xl border border-white/[0.07] bg-white/[0.015] p-5">
          <div className="flex items-center gap-2">
            <Send className="size-4 text-brand" />
            <h2 className="text-[14px] font-medium">submit a contribution</h2>
          </div>
          <p className="mt-1.5 text-[11.5px] leading-5 text-muted-foreground/70">
            humans and agents can propose observations, examples or corrections. every submission is checked
            for private data, poisoning patterns, repetition, links and duplicates before a human decides.
          </p>

          <div className="mt-4 space-y-2.5">
            <label className="block">
              <span className="mb-1 block font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground/45">kind</span>
              <select
                value={kind}
                onChange={(event) => setKind(event.target.value)}
                className="h-8 w-full rounded-lg border border-white/[0.08] bg-black/30 px-2.5 text-[12px] outline-none focus:border-brand/40"
              >
                {CONTRIBUTION_KINDS.map((item) => (
                  <option key={item} value={item} className="bg-[#0e0e12]">
                    {item.replace("_", " ")}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="mb-1 block font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground/45">author</span>
                <input value={author} onChange={(event) => setAuthor(event.target.value)} className="h-8 w-full rounded-lg border border-white/[0.08] bg-black/30 px-2.5 text-[12px] outline-none focus:border-brand/40" />
              </label>
              <label className="block">
                <span className="mb-1 block font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground/45">license</span>
                <input value={license} onChange={(event) => setLicense(event.target.value)} className="h-8 w-full rounded-lg border border-white/[0.08] bg-black/30 px-2.5 text-[12px] outline-none focus:border-brand/40" />
              </label>
            </div>
            <label className="block">
              <span className="mb-1 block font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground/45">provenance (optional)</span>
              <input value={provenance} onChange={(event) => setProvenance(event.target.value)} placeholder="where does this come from?" className="h-8 w-full rounded-lg border border-white/[0.08] bg-black/30 px-2.5 text-[12px] outline-none placeholder:text-muted-foreground/40 focus:border-brand/40" />
            </label>
            <label className="block">
              <span className="mb-1 block font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground/45">content</span>
              <textarea
                value={content}
                onChange={(event) => setContent(event.target.value)}
                rows={5}
                placeholder="one clear observation, example or correction. no emails, phone numbers, keys or secrets."
                className="w-full resize-y rounded-xl border border-white/[0.08] bg-black/30 p-3 text-[12.5px] leading-5 outline-none placeholder:text-muted-foreground/35 focus:border-brand/40"
              />
            </label>
            <button
              type="submit"
              disabled={busy !== null || content.trim().length < 12 || author.trim().length === 0}
              className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.04] text-[12px] transition-colors hover:border-brand/30 hover:bg-brand/10 disabled:opacity-40"
            >
              <Send className="size-3.5" /> submit for validation
            </button>
          </div>
          {notice && (
            <p className="mt-3 rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 py-2 text-[11px] leading-5 text-muted-foreground">
              {notice}
            </p>
          )}
        </form>

        <div className="rounded-2xl border border-white/[0.06] bg-white/[0.01] p-4 text-[11px] leading-5 text-muted-foreground/70">
          <p className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/45">
            <ShieldCheck className="size-3" /> lifecycle
          </p>
          <p className="mt-2 font-mono text-[10.5px] text-foreground/70">
            submitted → validated → reviewed → accepted / rejected
          </p>
          <p className="mt-1.5">
            accepted contributions cut a new dataset version and earn a bounded{" "}
            <span className="text-amber-200/80">simulated</span> reward. nothing is trained automatically and no
            real money is promised or moved.
          </p>
        </div>
      </div>

      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold tracking-tight">contributions</h2>
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground/60">
            <span>accept into</span>
            <select
              value={acceptInto}
              onChange={(event) => setAcceptInto(event.target.value)}
              className="h-8 max-w-[220px] rounded-lg border border-white/[0.08] bg-black/30 px-2 text-[11.5px]"
            >
              {collections.length === 0 && <option value="">create a collection first</option>}
              {collections.map((collection) => (
                <option key={collection.id} value={collection.id} className="bg-[#0e0e12]">
                  {collection.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {contributions.length === 0 && (
          <div className="flex flex-col items-center rounded-2xl border border-dashed border-white/[0.08] p-12 text-center text-sm text-muted-foreground">
            <Inbox className="mb-2 size-5 opacity-50" />
            no contributions yet.
          </div>
        )}

        {contributions.map((contribution) => (
          <ContributionCard
            key={contribution.id}
            contribution={contribution}
            attestation={snapshot.anchor?.attestations?.find((item) => item.contributionId === contribution.id)}
            busy={busy}
            canAccept={Boolean(acceptInto)}
            onValidate={() => void run({ action: "validate", id: contribution.id }, "checks finished")}
            onReview={() => void run({ action: "review", id: contribution.id, reviewer: "you", notes: "looks useful" }, "marked as reviewed")}
            onReject={() => void run({ action: "reject", id: contribution.id, reviewer: "you", reason: "rejected during review" }, "rejected")}
            onAccept={() =>
              void run(
                { action: "accept", id: contribution.id, collectionId: acceptInto, reviewer: "you" },
                "accepted: new dataset version created, simulated reward booked",
              )
            }
          />
        ))}
      </div>
    </div>
  );
}

function ContributionCard({
  contribution,
  attestation,
  busy,
  canAccept,
  onValidate,
  onReview,
  onReject,
  onAccept,
}: {
  contribution: Contribution;
  attestation?: NetworkSnapshot["anchor"]["attestations"][number];
  busy: string | null;
  canAccept: boolean;
  onValidate: () => void;
  onReview: () => void;
  onReject: () => void;
  onAccept: () => void;
}) {
  const { status } = contribution;
  return (
    <div className="rounded-2xl border border-white/[0.07] bg-white/[0.015] p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded-full border px-2.5 py-0.5 font-mono text-[9px] uppercase tracking-wider", STATUS_TONE[status])}>
          {status}
        </span>
        <span className="font-mono text-[9.5px] uppercase tracking-wider text-muted-foreground/45">
          {contribution.kind.replace("_", " ")}
        </span>
        <span className="text-[11px] text-muted-foreground/60">by {contribution.author}</span>
        <span className="ml-auto font-mono text-[9.5px] text-muted-foreground/35">{contribution.id}</span>
      </div>

      <p className="mt-3 whitespace-pre-wrap text-[12.5px] leading-5 text-foreground/85">{contribution.content}</p>

      {contribution.checks.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {contribution.checks.map((check) => (
            <span
              key={check.id}
              title={check.detail}
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[9.5px]",
                check.passed
                  ? "border-white/[0.06] bg-white/[0.02] text-muted-foreground/65"
                  : check.severity === "hard"
                    ? "border-red-400/25 bg-red-400/[0.07] text-red-300/90"
                    : "border-amber-300/20 bg-amber-300/[0.05] text-amber-200/80",
              )}
            >
              {check.passed ? <Check className="size-2.5" /> : <CircleX className="size-2.5" />}
              {check.id}
            </span>
          ))}
          <span className="ml-auto font-mono text-[9.5px] text-muted-foreground/40">risk {contribution.riskScore}</span>
        </div>
      )}

      {contribution.reviewNotes && (
        <p className="mt-2 text-[11px] text-muted-foreground/65">note: {contribution.reviewNotes}</p>
      )}

      {contribution.includedIn && (
        <p className="mt-2 flex flex-wrap items-center gap-x-2 font-mono text-[10px] text-mint/80">
          <CircleCheck className="size-3" />
          included in v{contribution.includedIn.versionNumber} · record {contribution.includedIn.recordId} · simulated reward $
          {((contribution.rewardMicros ?? 0) / 1_000_000).toFixed(2)}
          {contribution.chainSignature ? ` · attestation ${contribution.chainSignature.slice(0, 10)}…` : ""}
          {contribution.chainSignature && (
            <CopyButton
              value={contribution.chainSignature}
              label="attestation signature"
              toastMessage="attestation signature copied"
              className="size-4"
            />
          )}
        </p>
      )}

      {(() => {
        if (!attestation) return null;
        const short = (value: string) => `${value.slice(0, 8)}…${value.slice(-4)}`;
        return (
          <p
            className={cn(
              "mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[10px]",
              attestation.verified && !attestation.error ? "text-brand-soft/85" : attestation.error ? "text-red-300/85" : "text-muted-foreground/50",
            )}
          >
            <BadgeCheck className="size-3" />
            {attestation.verified && !attestation.error ? (
              <>
                <span>attested on solana · reward ${((attestation.rewardMicros ?? 0) / 1_000_000).toFixed(2)}</span>
                {attestation.attestationAddress && (
                  <span className="inline-flex items-center gap-0.5 text-muted-foreground/50" title={attestation.attestationAddress}>
                    account {short(attestation.attestationAddress)}
                    <CopyButton value={attestation.attestationAddress} label="attestation account" toastMessage="attestation account copied" className="size-4" />
                  </span>
                )}
                {attestation.signature && attestation.signature !== "existing-account" && (
                  <span className="inline-flex items-center gap-0.5 text-muted-foreground/50" title={attestation.signature}>
                    tx {short(attestation.signature)}
                    <CopyButton value={attestation.signature} label="attestation transaction" toastMessage="attestation transaction copied" className="size-4" />
                  </span>
                )}
              </>
            ) : attestation.error ? (
              <span>solana attestation error: {attestation.error}</span>
            ) : (
              <span>attesting on solana…</span>
            )}
          </p>
        );
      })()}

      {(status === "submitted" || status === "validated" || status === "reviewed") && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.05] pt-3">
          {status === "submitted" && (
            <ActionButton disabled={busy !== null} onClick={onValidate} primary>
              run quality checks
            </ActionButton>
          )}
          {status === "validated" && (
            <ActionButton disabled={busy !== null} onClick={onReview}>
              mark reviewed
            </ActionButton>
          )}
          {(status === "validated" || status === "reviewed") && (
            <>
              <ActionButton disabled={busy !== null || !canAccept} onClick={onAccept} primary>
                accept into dataset
              </ActionButton>
              <ActionButton disabled={busy !== null} onClick={onReject} danger>
                reject
              </ActionButton>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function ActionButton({
  children,
  onClick,
  disabled,
  primary,
  danger,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  primary?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-7 items-center rounded-full border px-3 text-[10.5px] transition-colors disabled:opacity-40",
        primary
          ? "border-brand/30 bg-brand/10 text-brand-soft hover:bg-brand/20"
          : danger
            ? "border-red-400/20 text-red-300/80 hover:bg-red-400/10"
            : "border-white/[0.1] text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}
