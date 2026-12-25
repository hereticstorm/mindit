"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Download, FilePlus2, GitCompare, Layers, Pencil, Plus, Trash2, X } from "lucide-react";
import type { DatasetComparison, NetworkSnapshot } from "@mindit/network";
import { CopyButton } from "@/components/ui/copy-button";
import { cn } from "@/lib/utils";

type Collections = NetworkSnapshot["collections"];
type Collection = Collections[number];

const KINDS = ["knowledge", "training_example", "eval_example", "research_note", "correction", "agent_trajectory"] as const;
const FORMATS = ["jsonl", "json", "markdown", "text"] as const;

const SAMPLE_JSONL = `{"kind":"training_example","content":"a blockhash identifies which recent block a transaction was built against."}
{"kind":"training_example","content":"compute units measure the work an instruction performs on solana."}`;

function kindTone(kind: string): string {
  switch (kind) {
    case "knowledge":
      return "border-sky-300/20 bg-sky-300/[0.06] text-sky-200/80";
    case "training_example":
      return "border-brand/25 bg-brand/10 text-brand-soft";
    case "eval_example":
      return "border-mint/20 bg-mint/[0.07] text-mint/90";
    default:
      return "border-amber-300/20 bg-amber-300/[0.06] text-amber-200/80";
  }
}

export function KnowledgePanel({
  snapshot,
  act,
  busy,
}: {
  snapshot: NetworkSnapshot;
  act: (url: string, body: Record<string, unknown>) => Promise<unknown>;
  busy: string | null;
}) {
  const collections = snapshot.collections;
  const [selectedId, setSelectedId] = useState<string | null>(collections[0]?.id ?? null);
  const selected = collections.find((item) => item.id === selectedId) ?? collections[0] ?? null;

  useEffect(() => {
    if (selected && selected.id !== selectedId) setSelectedId(selected.id);
  }, [selected, selectedId]);

  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [format, setFormat] = useState<(typeof FORMATS)[number]>("jsonl");
  const [kind, setKind] = useState<(typeof KINDS)[number]>("knowledge");
  const [content, setContent] = useState("");
  const [author, setAuthor] = useState("you");
  const [license, setLicense] = useState("CC-BY-4.0");
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; content: string } | null>(null);
  const [versionNote, setVersionNote] = useState("");
  const [compareFrom, setCompareFrom] = useState("");
  const [compareTo, setCompareTo] = useState("");
  const [comparison, setComparison] = useState<DatasetComparison | null>(null);

  const versions = selected?.versions ?? [];
  useEffect(() => {
    if (versions.length >= 1) {
      setCompareFrom((current) => current || versions[0]!.id);
      setCompareTo((current) => current || versions[versions.length - 1]!.id);
    }
  }, [versions]);

  const totals = useMemo(() => {
    if (!selected) return null;
    const byKind: Record<string, number> = {};
    for (const record of selected.records) byKind[record.kind] = (byKind[record.kind] ?? 0) + 1;
    return byKind;
  }, [selected]);

  async function run(task: () => Promise<unknown>, pending: string) {
    setNotice(null);
    try {
      void pending;
      await task();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "action failed");
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
      {/* collections */}
      <div className="space-y-3">
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.015] p-4">
          <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/45">collections</p>
          <div className="mt-3 space-y-1">
            {collections.length === 0 && (
              <p className="py-2 text-[11.5px] text-muted-foreground/60">no collections yet.</p>
            )}
            {collections.map((collection) => (
              <button
                key={collection.id}
                type="button"
                onClick={() => {
                  setSelectedId(collection.id);
                  setComparison(null);
                  setEditing(null);
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] transition-colors",
                  selected?.id === collection.id
                    ? "bg-white/[0.07] text-foreground"
                    : "text-muted-foreground hover:bg-white/[0.035] hover:text-foreground",
                )}
              >
                <Layers className="size-3.5 shrink-0 text-brand/70" />
                <span className="min-w-0 flex-1 truncate">{collection.name}</span>
                <span className="font-mono text-[9.5px] text-muted-foreground/45">
                  {collection.records.length} · v{collection.versions.length}
                </span>
              </button>
            ))}
          </div>

          <form
            className="mt-4 space-y-2 border-t border-white/[0.06] pt-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                const result = (await act("/api/network/collections", {
                  action: "create",
                  name: newName,
                  description: newDesc,
                })) as { collection?: Collection };
                if (result.collection) setSelectedId(result.collection.id);
                setNewName("");
                setNewDesc("");
                setNotice("collection created");
              }, "create-collection");
            }}
          >
            <input
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder="new collection name"
              className="h-8 w-full rounded-lg border border-white/[0.08] bg-black/30 px-2.5 text-[12px] outline-none placeholder:text-muted-foreground/40 focus:border-brand/40"
            />
            <input
              value={newDesc}
              onChange={(event) => setNewDesc(event.target.value)}
              placeholder="what is it for? (optional)"
              className="h-8 w-full rounded-lg border border-white/[0.08] bg-black/30 px-2.5 text-[12px] outline-none placeholder:text-muted-foreground/40 focus:border-brand/40"
            />
            <button
              type="submit"
              disabled={busy !== null || newName.trim().length < 2}
              className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.03] text-[11px] transition-colors hover:border-brand/30 hover:bg-brand/10 disabled:opacity-40"
            >
              <Plus className="size-3.5" /> create collection
            </button>
          </form>
        </div>

        <div className="rounded-2xl border border-white/[0.06] bg-white/[0.01] p-4 text-[11px] leading-5 text-muted-foreground/70">
          <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/45">what goes where</p>
          <p className="mt-2">
            <span className="text-sky-200/80">knowledge</span> → available for retrieval.
          </p>
          <p>
            <span className="text-brand-soft">training / eval examples</span> → only used when
            an experiment explicitly selects this dataset version.
          </p>
          <p>
            <span className="text-foreground/80">parameters</span> → change only after a training run.
          </p>
        </div>
      </div>

      {/* selected collection */}
      <div className="min-w-0 space-y-4">
        {notice && (
          <div className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-2 text-[11.5px] text-muted-foreground">
            {notice}
            <button type="button" onClick={() => setNotice(null)} className="ml-auto opacity-60 hover:opacity-100">
              <X className="size-3" />
            </button>
          </div>
        )}

        {!selected ? (
          <div className="rounded-2xl border border-dashed border-white/[0.08] p-10 text-center text-sm text-muted-foreground">
            create a collection to start importing knowledge.
          </div>
        ) : (
          <>
            <div className="rounded-2xl border border-white/[0.07] bg-white/[0.015] p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold tracking-tight">{selected.name}</h2>
                  <p className="mt-1 text-[12px] text-muted-foreground">
                    {selected.description || "no description"} · {selected.license} · by {selected.author}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {versions.map((version) => (
                    <span
                      key={version.id}
                      title={`manifest ${version.manifestCid}`}
                      className="rounded-full border border-white/[0.08] bg-white/[0.02] px-2.5 py-1 font-mono text-[10px] text-muted-foreground/70"
                    >
                      v{version.number} · {version.recordCount}
                    </span>
                  ))}
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2">
                {totals &&
                  Object.entries(totals).map(([recordKind, count]) => (
                    <span
                      key={recordKind}
                      className={cn("rounded-full border px-2 py-0.5 font-mono text-[9.5px]", kindTone(recordKind))}
                    >
                      {recordKind.replace("_", " ")} · {count}
                    </span>
                  ))}
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-4">
                <input
                  value={versionNote}
                  onChange={(event) => setVersionNote(event.target.value)}
                  placeholder="version note (optional)"
                  className="h-8 min-w-[180px] flex-1 rounded-lg border border-white/[0.08] bg-black/30 px-2.5 text-[12px] outline-none placeholder:text-muted-foreground/40 focus:border-brand/40"
                />
                <button
                  type="button"
                  disabled={busy !== null || selected.records.length === 0}
                  onClick={() =>
                    void run(async () => {
                      const result = (await act("/api/network/collections", {
                        action: "version",
                        collectionId: selected.id,
                        note: versionNote || undefined,
                      })) as { version?: { number: number; manifestCid: string } };
                      setVersionNote("");
                      setNotice(`dataset v${result.version?.number} manifest ${result.version?.manifestCid.slice(0, 24)}…`);
                    }, "version")
                  }
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-brand/30 bg-brand/10 px-3.5 text-[11px] text-brand-soft transition-colors hover:bg-brand/20 disabled:opacity-40"
                >
                  <FilePlus2 className="size-3.5" />
                  {busy === "version" ? "hashing & writing manifest…" : "freeze new version"}
                </button>
                <a
                  href={`/api/network/collections?collectionId=${selected.id}`}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/[0.1] px-3.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                >
                  <Download className="size-3.5" /> export jsonl
                </a>
              </div>
            </div>

            {/* import */}
            <div className="rounded-2xl border border-white/[0.07] bg-white/[0.015] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[13px] font-medium">import records</h3>
                  <p className="mt-0.5 text-[11px] text-muted-foreground/70">
                    text, markdown, json array or jsonl. exact duplicates are skipped by content hash.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setFormat("jsonl");
                    setKind("training_example");
                    setContent(SAMPLE_JSONL);
                  }}
                  className="rounded-full border border-white/[0.08] px-2.5 py-1 font-mono text-[9.5px] uppercase tracking-wider text-muted-foreground/60 transition-colors hover:text-foreground"
                >
                  use sample
                </button>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                <select
                  value={format}
                  onChange={(event) => setFormat(event.target.value as (typeof FORMATS)[number])}
                  aria-label="import format"
                  className="h-8 rounded-lg border border-white/[0.08] bg-black/30 px-2 text-[11.5px] outline-none focus:border-brand/40"
                >
                  {FORMATS.map((item) => (
                    <option key={item} value={item} className="bg-[#0e0e12]">
                      {item}
                    </option>
                  ))}
                </select>
                <select
                  value={kind}
                  onChange={(event) => setKind(event.target.value as (typeof KINDS)[number])}
                  aria-label="default record kind"
                  className="h-8 rounded-lg border border-white/[0.08] bg-black/30 px-2 text-[11.5px] outline-none focus:border-brand/40"
                >
                  {KINDS.map((item) => (
                    <option key={item} value={item} className="bg-[#0e0e12]">
                      {item.replace("_", " ")}
                    </option>
                  ))}
                </select>
                <input
                  value={author}
                  onChange={(event) => setAuthor(event.target.value)}
                  placeholder="author"
                  className="h-8 w-28 rounded-lg border border-white/[0.08] bg-black/30 px-2 text-[11.5px] outline-none placeholder:text-muted-foreground/40 focus:border-brand/40"
                />
                <input
                  value={license}
                  onChange={(event) => setLicense(event.target.value)}
                  placeholder="license"
                  className="h-8 w-28 rounded-lg border border-white/[0.08] bg-black/30 px-2 text-[11.5px] outline-none placeholder:text-muted-foreground/40 focus:border-brand/40"
                />
              </div>

              <textarea
                value={content}
                onChange={(event) => setContent(event.target.value)}
                rows={5}
                placeholder={`paste ${format} here…`}
                className="mt-2 w-full resize-y rounded-xl border border-white/[0.08] bg-black/30 p-3 font-mono text-[11.5px] leading-5 outline-none placeholder:text-muted-foreground/35 focus:border-brand/40"
              />

              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] text-muted-foreground/45">
                  {content.trim() ? `${content.length} chars` : "private documents stay local — nothing is uploaded to public storage"}
                </span>
                <button
                  type="button"
                  disabled={busy !== null || !content.trim()}
                  onClick={() =>
                    void run(async () => {
                      const result = (await act("/api/network/collections", {
                        action: "import",
                        collectionId: selected.id,
                        format,
                        kind,
                        content,
                        author: author || undefined,
                        license: license || undefined,
                      })) as { added?: unknown[]; duplicates?: number; errors?: string[] };
                      setContent("");
                      setNotice(
                        `added ${result.added?.length ?? 0} records · ${result.duplicates ?? 0} duplicates skipped${result.errors?.length ? ` · ${result.errors.length} parse errors` : ""}`,
                      );
                    }, "import")
                  }
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.04] px-3.5 text-[11px] transition-colors hover:border-brand/30 hover:bg-brand/10 disabled:opacity-40"
                >
                  <Plus className="size-3.5" /> {busy === "import" ? "importing…" : "import"}
                </button>
              </div>
            </div>

            {/* records */}
            <div className="rounded-2xl border border-white/[0.07] bg-white/[0.015] p-5">
              <div className="flex items-center justify-between">
                <h3 className="text-[13px] font-medium">records</h3>
                <span className="font-mono text-[10px] text-muted-foreground/45">{selected.records.length} records</span>
              </div>
              <div className="scrollbar-thin mt-3 max-h-[380px] space-y-2 overflow-y-auto pr-1">
                {selected.records.length === 0 && (
                  <p className="py-4 text-center text-[12px] text-muted-foreground/60">empty. import something above.</p>
                )}
                {selected.records.map((record) => (
                  <div key={record.id} className="rounded-xl border border-white/[0.05] bg-black/20 p-3">
                    <div className="flex items-start gap-2">
                      <span className={cn("mt-0.5 shrink-0 rounded-full border px-1.5 py-px font-mono text-[8.5px] uppercase tracking-wider", kindTone(record.kind))}>
                        {record.kind.replace("_", " ")}
                      </span>
                      <span className="ml-auto shrink-0 font-mono text-[9.5px] text-muted-foreground/35" title={record.contentHash}>
                        {record.contentHash.slice(0, 10)}
                      </span>
                    </div>
                    {editing?.id === record.id ? (
                      <div className="mt-2">
                        <textarea
                          value={editing.content}
                          onChange={(event) => setEditing({ id: record.id, content: event.target.value })}
                          rows={3}
                          className="w-full resize-y rounded-lg border border-brand/30 bg-black/40 p-2 text-[12px] outline-none"
                        />
                        <div className="mt-2 flex gap-2">
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() =>
                              void run(async () => {
                                await act("/api/network/collections", {
                                  action: "edit_record",
                                  collectionId: selected.id,
                                  recordId: record.id,
                                  content: editing.content,
                                });
                                setEditing(null);
                                setNotice("record updated — freeze a new version to commit the change");
                              }, "edit")
                            }
                            className="inline-flex h-7 items-center gap-1 rounded-full border border-mint/30 bg-mint/10 px-2.5 text-[10.5px] text-mint"
                          >
                            <Check className="size-3" /> save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditing(null)}
                            className="inline-flex h-7 items-center gap-1 rounded-full border border-white/[0.1] px-2.5 text-[10.5px] text-muted-foreground"
                          >
                            cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <p className="mt-2 whitespace-pre-wrap text-[12.5px] leading-5 text-foreground/80">{record.content}</p>
                        <div className="mt-2 flex items-center gap-3 text-[10px] text-muted-foreground/45">
                          <span>{record.author}</span>
                          <span>{record.license}</span>
                          <button
                            type="button"
                            onClick={() => setEditing({ id: record.id, content: record.content })}
                            className="ml-auto flex items-center gap-1 hover:text-foreground"
                          >
                            <Pencil className="size-2.5" /> edit
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void run(async () => {
                                await act("/api/network/collections", {
                                  action: "delete_record",
                                  collectionId: selected.id,
                                  recordId: record.id,
                                });
                              }, "delete")
                            }
                            className="flex items-center gap-1 hover:text-red-300"
                          >
                            <Trash2 className="size-2.5" /> delete
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* versions */}
            <div className="rounded-2xl border border-white/[0.07] bg-white/[0.015] p-5">
              <h3 className="text-[13px] font-medium">version history</h3>
              {versions.length === 0 ? (
                <p className="mt-2 text-[12px] text-muted-foreground/60">
                  no versions yet. freeze one to create a content-addressed manifest in the vault.
                </p>
              ) : (
                <div className="mt-3 space-y-2">
                  {[...versions].reverse().map((version) => (
                    <div key={version.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-white/[0.05] bg-black/20 px-3 py-2.5 text-[11.5px]">
                      <span className="rounded-full border border-white/[0.08] px-2 py-0.5 font-mono text-[10px] text-foreground/80">v{version.number}</span>
                      <span className="text-muted-foreground/70">{version.recordCount} records</span>
                      <span className="inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground/45">
                        records root {version.recordsHash.slice(0, 14)}…
                        <CopyButton value={version.recordsHash} label="records root" toastMessage="records root copied" className="size-4" />
                      </span>
                      <a
                        href={`/api/network/collections?collectionId=${selected.id}&versionId=${version.id}`}
                        className="ml-auto text-[10.5px] text-brand-soft hover:underline"
                      >
                        export
                      </a>
                      <span className="flex w-full min-w-0 items-center gap-1 font-mono text-[9.5px] text-muted-foreground/35">
                        <span className="min-w-0 truncate" title={version.manifestCid}>
                          manifest {version.manifestCid}
                        </span>
                        <CopyButton value={version.manifestCid} label="manifest cid" toastMessage="manifest cid copied" className="size-4" />
                      </span>
                      {version.note && <span className="w-full text-[10.5px] text-muted-foreground/55">“{version.note}”</span>}
                    </div>
                  ))}
                </div>
              )}

              {versions.length >= 2 && (
                <div className="mt-4 border-t border-white/[0.06] pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <GitCompare className="size-3.5 text-muted-foreground/50" />
                    <select
                      value={compareFrom}
                      onChange={(event) => setCompareFrom(event.target.value)}
                      className="h-8 rounded-lg border border-white/[0.08] bg-black/30 px-2 text-[11.5px]"
                    >
                      {versions.map((version) => (
                        <option key={version.id} value={version.id} className="bg-[#0e0e12]">
                          v{version.number}
                        </option>
                      ))}
                    </select>
                    <span className="text-muted-foreground/40">→</span>
                    <select
                      value={compareTo}
                      onChange={(event) => setCompareTo(event.target.value)}
                      className="h-8 rounded-lg border border-white/[0.08] bg-black/30 px-2 text-[11.5px]"
                    >
                      {versions.map((version) => (
                        <option key={version.id} value={version.id} className="bg-[#0e0e12]">
                          v{version.number}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        void run(async () => {
                          const result = (await act("/api/network/collections", {
                            action: "compare",
                            collectionId: selected.id,
                            fromVersionId: compareFrom,
                            toVersionId: compareTo,
                          })) as { comparison?: DatasetComparison };
                          setComparison(result.comparison ?? null);
                        }, "compare")
                      }
                      className="h-8 rounded-full border border-white/[0.1] px-3 text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      compare
                    </button>
                  </div>
                  {comparison && (
                    <div className="mt-3 flex flex-wrap gap-2 font-mono text-[10px]">
                      <span className="rounded-full border border-mint/20 bg-mint/[0.06] px-2 py-1 text-mint/90">+{comparison.added.length} added</span>
                      <span className="rounded-full border border-amber-300/20 bg-amber-300/[0.05] px-2 py-1 text-amber-200/80">~{comparison.changed.length} changed</span>
                      <span className="rounded-full border border-red-400/20 bg-red-400/[0.05] px-2 py-1 text-red-300/80">−{comparison.removed.length} removed</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
