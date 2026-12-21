import { createHash, createHmac } from "node:crypto";
import { openAsBlob } from "node:fs";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import type { Vault } from "./vault";
import type { ArtifactMeta } from "./types";

export interface RemotePublishResult {
  adapter: string;
  uri: string;
  gatewayUrl?: string;
}

/**
 * optional publisher that copies an artifact from the local vault to somewhere
 * else (ipfs, s3-compatible, ...). it never replaces the content address: the
 * same cid must still verify after download.
 */
export interface RemoteVaultAdapter {
  readonly id: string;
  readonly name: string;
  publish(vault: Vault, cid: string): Promise<RemotePublishResult>;
}

export interface IpfsAdapterConfig {
  /** kubo http api, e.g. http://localhost:5001 */
  apiUrl: string;
  /** optional gateway for human-friendly links */
  gatewayUrl?: string;
}

/** publishes to an IPFS node via the Kubo HTTP API. streams the file as a Blob. */
export class IpfsRemoteAdapter implements RemoteVaultAdapter {
  readonly id = "ipfs";
  readonly name = "IPFS";

  constructor(private readonly config: IpfsAdapterConfig) {}

  async publish(vault: Vault, cid: string): Promise<RemotePublishResult> {
    const meta = await vault.stat(cid);
    const blob = await openAsBlob(vault.blobPath(cid), { type: meta.mime });
    const form = new FormData();
    form.append("file", blob, meta.name);

    const base = this.config.apiUrl.replace(/\/+$/, "");
    const response = await fetch(`${base}/api/v0/add?pin=true&cid-version=1`, {
      method: "POST",
      body: form,
    });
    if (!response.ok) throw new Error(`ipfs add failed with ${response.status}`);

    const payload = (await response.json()) as { Hash?: string };
    if (!payload.Hash) throw new Error("ipfs add returned no hash");

    return {
      adapter: this.id,
      uri: `ipfs://${payload.Hash}`,
      gatewayUrl: this.config.gatewayUrl
        ? `${this.config.gatewayUrl.replace(/\/+$/, "")}/${payload.Hash}`
        : undefined,
    };
  }
}

export interface S3AdapterConfig {
  endpoint: string;
  bucket: string;
  region?: string;
  accessKeyId: string;
  secretAccessKey: string;
  prefix?: string;
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

function encodeKeyPath(key: string): string {
  return key.split("/").map(encodeURIComponent).join("/");
}

/** s3-compatible publisher (works with aws s3, cloudflare r2, minio) using sigv4 PUT. */
export class S3RemoteAdapter implements RemoteVaultAdapter {
  readonly id = "s3";
  readonly name = "S3-compatible";

  constructor(private readonly config: S3AdapterConfig) {}

  async publish(vault: Vault, cid: string): Promise<RemotePublishResult> {
    const meta: ArtifactMeta = await vault.stat(cid);
    const hex = cid.replace(/^sha256:/, "");
    const key = `${(this.config.prefix ?? "mindit/").replace(/\/?$/, "/")}sha256/${hex}`;
    const region = this.config.region ?? "auto";
    const endpoint = this.config.endpoint.replace(/\/+$/, "");
    const url = new URL(`${endpoint}/${this.config.bucket}/${encodeKeyPath(key)}`);

    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = hex;
    const file = await stat(vault.blobPath(cid));

    const canonicalHeaders =
      `content-type:${meta.mime}\n` +
      `host:${url.host}\n` +
      `x-amz-content-sha256:${payloadHash}\n` +
      `x-amz-date:${amzDate}\n`;
    const signedHeaders = "content-type;host;x-amz-content-sha256;x-amz-date";
    const canonicalRequest = [
      "PUT",
      url.pathname,
      "",
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join("\n");
    const scope = `${dateStamp}/${region}/s3/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      scope,
      createHash("sha256").update(canonicalRequest).digest("hex"),
    ].join("\n");

    const signingKey = hmac(
      hmac(hmac(hmac(`AWS4${this.config.secretAccessKey}`, dateStamp), region), "s3"),
      "aws4_request",
    );
    const signature = createHmac("sha256", signingKey).update(stringToSign).digest("hex");

    const fileStream = Readable.toWeb(
      createReadStream(vault.blobPath(cid)),
    ) as unknown as ReadableStream<Uint8Array>;

    const response = await fetch(url, {
      method: "PUT",
      headers: {
        "content-type": meta.mime,
        "content-length": String(file.size),
        "x-amz-content-sha256": payloadHash,
        "x-amz-date": amzDate,
        authorization: `AWS4-HMAC-SHA256 Credential=${this.config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
      },
      body: fileStream,
      duplex: "half",
    } as RequestInit & { duplex: "half" });

    if (!response.ok) throw new Error(`s3 put failed with ${response.status}`);
    return { adapter: this.id, uri: `s3://${this.config.bucket}/${key}` };
  }
}

/** build the list of configured remote adapters from env. empty when nothing is set. */
export function remoteAdaptersFromEnv(env: Record<string, string | undefined> = process.env): RemoteVaultAdapter[] {
  const adapters: RemoteVaultAdapter[] = [];
  if (env.MINDIT_IPFS_API_URL) {
    adapters.push(
      new IpfsRemoteAdapter({
        apiUrl: env.MINDIT_IPFS_API_URL,
        gatewayUrl: env.MINDIT_IPFS_GATEWAY_URL,
      }),
    );
  }
  if (env.MINDIT_S3_ENDPOINT && env.MINDIT_S3_BUCKET && env.MINDIT_S3_ACCESS_KEY && env.MINDIT_S3_SECRET_KEY) {
    adapters.push(
      new S3RemoteAdapter({
        endpoint: env.MINDIT_S3_ENDPOINT,
        bucket: env.MINDIT_S3_BUCKET,
        accessKeyId: env.MINDIT_S3_ACCESS_KEY,
        secretAccessKey: env.MINDIT_S3_SECRET_KEY,
        region: env.MINDIT_S3_REGION,
        prefix: env.MINDIT_S3_PREFIX,
      }),
    );
  }
  return adapters;
}
