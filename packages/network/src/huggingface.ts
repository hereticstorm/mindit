import { sha256 } from "./store";

export interface HfFile {
  path: string;
  size?: number;
  sha256?: string;
  lfs?: boolean;
}

export interface HfModelInfo {
  repoId: string;
  commitSha: string;
  author?: string;
  license?: string;
  pipelineTag?: string;
  libraryName?: string;
  architecture?: string;
  totalParameters?: number;
  downloads?: number;
  likes?: number;
  gated?: boolean;
  private?: boolean;
  lastModified?: string;
  tags: string[];
  files: HfFile[];
  filesRoot: string;
}

interface HfApiSibling {
  rfilename?: string;
  size?: number;
  lfs?: { sha256?: string; size?: number } | null;
}

interface HfApiModel {
  id?: string;
  modelId?: string;
  author?: string;
  sha?: string;
  lastModified?: string;
  private?: boolean;
  gated?: boolean | string;
  downloads?: number;
  likes?: number;
  tags?: string[];
  pipeline_tag?: string;
  library_name?: string;
  safetensors?: { total?: number } | null;
  config?: { architectures?: string[]; model_type?: string } | null;
  cardData?: { license?: string | string[] } | null;
  siblings?: HfApiSibling[];
}

/** commitment over the file list: sha256 of "path:sha256|size" lines sorted by path. */
export function hfFilesRoot(files: HfFile[]): string {
  return sha256(
    [...files]
      .sort((a, b) => a.path.localeCompare(b.path))
      .map((file) => `${file.path}:${file.sha256 ?? file.size ?? ""}`)
      .join("\n"),
  );
}

function licenseOf(cardData: HfApiModel["cardData"], tags: string[]): string | undefined {
  const raw = cardData?.license;
  if (typeof raw === "string" && raw) return raw;
  if (Array.isArray(raw) && raw[0]) return raw[0];
  const tag = tags.find((item) => item.startsWith("license:"));
  return tag?.slice("license:".length);
}

/**
 * fetch public metadata for a Hugging Face model (no token needed). returns the
 * commit sha plus the file list with LFS sha-256 digests, which we commit to via
 * `filesRoot` inside a model-card artifact in the vault. weights are NOT copied.
 */
export async function fetchHuggingFaceModel(
  repoId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<HfModelInfo> {
  const clean = repoId.trim().replace(/^https?:\/\/huggingface\.co\//, "").replace(/\/+$/, "");
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(clean)) {
    throw new Error("repoId must look like owner/model (e.g. HuggingFaceTB/SmolLM2-135M-Instruct)");
  }
  const response = await fetchImpl(`https://huggingface.co/api/models/${clean}?blobs=true`);
  if (response.status === 404) throw new Error(`hugging face model not found: ${clean}`);
  if (!response.ok) throw new Error(`hugging face returned ${response.status}`);

  const payload = (await response.json()) as HfApiModel;
  const tags = Array.isArray(payload.tags) ? payload.tags : [];
  const files: HfFile[] = (payload.siblings ?? [])
    .filter((item): item is HfApiSibling & { rfilename: string } => typeof item.rfilename === "string")
    .map((item) => ({
      path: item.rfilename,
      size: item.lfs?.size ?? item.size,
      sha256: item.lfs?.sha256,
      lfs: Boolean(item.lfs),
    }));

  return {
    repoId: payload.id ?? payload.modelId ?? clean,
    commitSha: payload.sha ?? "unknown",
    author: payload.author ?? clean.split("/")[0],
    license: licenseOf(payload.cardData, tags),
    pipelineTag: payload.pipeline_tag,
    libraryName: payload.library_name,
    architecture: payload.config?.architectures?.[0] ?? payload.config?.model_type,
    totalParameters: payload.safetensors?.total,
    downloads: payload.downloads,
    likes: payload.likes,
    gated: Boolean(payload.gated),
    private: payload.private,
    lastModified: payload.lastModified,
    tags,
    files,
    filesRoot: hfFilesRoot(files),
  };
}

export interface HfHubAuth {
  token: string;
  fetchImpl?: typeof fetch;
}

/** create a model repository on the Hub (idempotent: an existing repo is fine). */
export async function hfCreateRepo(
  repoId: string,
  auth: HfHubAuth & { private?: boolean },
): Promise<{ repoId: string; url: string; created: boolean }> {
  const fetchImpl = auth.fetchImpl ?? fetch;
  const [organization, ...rest] = repoId.split("/");
  const name = rest.join("/");
  if (!organization || !name) throw new Error("repoId must look like owner/model");

  const response = await fetchImpl("https://huggingface.co/api/repos/create", {
    method: "POST",
    headers: { authorization: `Bearer ${auth.token}`, "content-type": "application/json" },
    body: JSON.stringify({ name, organization, type: "model", private: Boolean(auth.private) }),
  });
  if (response.status === 409) return { repoId, url: `https://huggingface.co/${repoId}`, created: false };
  if (!response.ok) {
    throw new Error(`hugging face repo create failed with ${response.status}: ${(await response.text()).slice(0, 200)}`);
  }
  return { repoId, url: `https://huggingface.co/${repoId}`, created: true };
}

/** upload one file to a model repo via the Hub commit endpoint. */
export async function hfUploadFile(
  repoId: string,
  path: string,
  data: Uint8Array,
  auth: HfHubAuth & { message?: string },
): Promise<{ repoId: string; path: string; commitOid?: string }> {
  const fetchImpl = auth.fetchImpl ?? fetch;
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const url = `https://huggingface.co/api/models/${repoId}/upload/main/${encodedPath}`;
  const response = await fetchImpl(url, {
    method: "PUT",
    headers: {
      authorization: `Bearer ${auth.token}`,
      "content-type": "application/octet-stream",
      ...(auth.message ? { "x-hf-commit-message": auth.message } : {}),
    },
    body: data as unknown as BodyInit,
  });
  if (!response.ok) {
    throw new Error(`hugging face upload of ${path} failed with ${response.status}: ${(await response.text()).slice(0, 200)}`);
  }
  const payload = (await response.json().catch(() => ({}))) as { commitOid?: string };
  return { repoId, path, commitOid: payload.commitOid };
}
