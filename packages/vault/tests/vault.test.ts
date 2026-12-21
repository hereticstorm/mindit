import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ArtifactNotFoundError, Vault, VaultQuotaError, cidFromHex, sha256Hex } from "../src";

const dirs: string[] = [];
async function freshVault(options: { quotaBytes?: number; chunkSize?: number } = {}) {
  const root = await mkdtemp(join(tmpdir(), "mindit-vault-"));
  dirs.push(root);
  return { root, vault: new Vault({ root, ...options }) };
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("Vault", () => {
  it("stores text under its sha-256 cid and records metadata", async () => {
    const { vault } = await freshVault();
    const text = "solana pdas are accounts a program can sign for\n";
    const result = await vault.putText(text, { name: "notes.md", mime: "text/markdown", tags: ["demo"] });

    expect(result.cid).toBe(cidFromHex(sha256Hex(text)));
    expect(result.size).toBe(Buffer.byteLength(text));
    expect(result.deduped).toBe(false);

    const meta = await vault.stat(result.cid);
    expect(meta).toMatchObject({ name: "notes.md", mime: "text/markdown", tags: ["demo"], size: result.size });
    expect((await vault.readAll(result.cid)).toString("utf8")).toBe(text);
    expect(await vault.has(result.cid)).toBe(true);
  });

  it("dedupes identical bytes and does not double count usage", async () => {
    const { vault } = await freshVault();
    const first = await vault.putText("same bytes", { name: "a.txt" });
    const second = await vault.putText("same bytes", { name: "b.txt" });

    expect(second.cid).toBe(first.cid);
    expect(second.deduped).toBe(true);
    expect((await vault.usage()).bytes).toBe(10);
    expect((await vault.list())).toHaveLength(1);
  });

  it("streams large content into a chunk manifest and verifies it", async () => {
    const { vault } = await freshVault({ chunkSize: 16 });
    async function* source() {
      for (let index = 0; index < 10; index += 1) yield Buffer.from(`${index}`.padEnd(11, "x"));
    }
    const result = await vault.putStream(source(), { name: "stream.bin", mime: "application/octet-stream" });
    const manifest = await vault.manifest(result.cid);

    expect(result.size).toBe(110);
    expect(manifest.chunks).toHaveLength(7);
    expect(manifest.chunks.every((chunk) => chunk.size <= 16)).toBe(true);
    expect(manifest.chunks.reduce((sum, chunk) => sum + chunk.size, 0)).toBe(110);

    const verify = await vault.verify(result.cid);
    expect(verify).toMatchObject({ ok: true, chunksChecked: 7, size: 110 });
  });

  it("detects tampered bytes", async () => {
    const { vault } = await freshVault({ chunkSize: 8 });
    const { cid } = await vault.putText("0123456789abcdef", { name: "a.txt" });
    const path = vault.blobPath(cid);
    const bytes = await readFile(path);
    bytes[3] = 0x21;
    await (await import("node:fs/promises")).writeFile(path, bytes);

    const verify = await vault.verify(cid);
    expect(verify.ok).toBe(false);
    expect(verify.error).toContain("mismatch");
  });

  it("supports empty files", async () => {
    const { vault } = await freshVault();
    const { cid, size } = await vault.putText("", { name: "empty.txt" });
    expect(size).toBe(0);
    expect(cid).toBe(cidFromHex(sha256Hex("")));
    expect((await vault.verify(cid)).ok).toBe(true);
  });

  it("enforces the storage quota and leaves no artifact behind", async () => {
    const { vault } = await freshVault({ quotaBytes: 10 });
    await vault.putText("12345", { name: "ok.txt" });
    await expect(vault.putText("123456", { name: "too-big.txt" })).rejects.toBeInstanceOf(VaultQuotaError);

    expect((await vault.usage()).count).toBe(1);
    await vault.putText("123456", { name: "small-again.txt", tags: ["x"] }).catch(() => undefined);
    expect((await vault.usage()).bytes).toBe(5);
  });

  it("reads ranges and throws a typed error for unknown cids", async () => {
    const { vault } = await freshVault();
    const { cid } = await vault.putText("0123456789", { name: "digits.txt" });
    expect((await vault.readRange(cid, 2, 4)).toString("utf8")).toBe("2345");
    expect((await vault.readRange(cid, 99, 4)).length).toBe(0);

    await expect(vault.stat(`sha256:${"0".repeat(64)}`)).rejects.toBeInstanceOf(ArtifactNotFoundError);
    expect(await vault.has("not-a-cid")).toBe(false);
  });

  it("garbage collects unreferenced artifacts and respects keep + maxAgeMs", async () => {
    const { vault } = await freshVault();
    const old = await vault.putText("old", { name: "old.txt" });
    const kept = await vault.putText("kept", { name: "kept.txt" });
    const fresh = await vault.putText("fresh", { name: "fresh.txt" });

    const dry = await vault.gc({ keep: [kept.cid], dryRun: true });
    expect(dry.removed.sort()).toEqual([old.cid, fresh.cid].sort());
    expect(dry.freedBytes).toBe(8);
    expect((await vault.usage()).count).toBe(3);

    const real = await vault.gc({ keep: [kept.cid] });
    expect(real.removed).toHaveLength(2);
    expect((await vault.list()).map((meta) => meta.cid)).toEqual([kept.cid]);

    const aged = await vault.gc({ keep: [kept.cid], maxAgeMs: 60_000 });
    expect(aged.removed).toEqual([]);
  });

  it("exports the exact stored bytes", async () => {
    const { vault, root } = await freshVault();
    const { cid } = await vault.putText("export me", { name: "x.txt" });
    const destination = join(root, "out", "copy.txt");
    await vault.export(cid, destination);
    expect(await readFile(destination, "utf8")).toBe("export me");
  });
});
