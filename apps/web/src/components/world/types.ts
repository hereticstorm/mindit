export interface WorldSettlement {
  id: string;
  refId: string;
  kind: "model" | "agent";
  name: string;
  islandId: string;
  status: string;
  modelKey?: string | null;
  modelKind?: string;
  parentKey?: string | null;
  role?: string;
  simulated: boolean;
  serving?: boolean;
  parameterCount?: number;
  improved?: boolean | null;
  budgetUsd?: number;
  spentUsd?: number;
  tasksCompleted?: number;
  tasksFailed?: number;
  /** on-chain mirror info (present when a Solana anchor cluster is configured) */
  anchorAddress?: string | null;
  anchorVerified?: boolean;
  anchorPolicyAddress?: string | null;
  anchorSpentMicros?: number | null;
  anchorStatus?: string | null;
}

export interface WorldIsland {
  id: string;
  name: string;
  kind: "family" | "community";
  seed: number;
  models: string[];
  agents: string[];
}

export interface WorldEdge {
  id: string;
  from: string;
  to: string;
  type: "lineage" | "binding" | "activity";
  simulated: boolean;
  origin?: string;
  ts?: string;
  summary?: string;
}

export interface WorldActivityEvent {
  seq: number;
  id: string;
  ts: string;
  type: string;
  origin: "live" | "simulated";
  actor: { kind: string; id: string; label?: string };
  target?: { kind: string; id: string };
  summary: string;
  data?: Record<string, unknown>;
}

export interface WorldModel {
  key: string;
  id: string;
  version: string;
  family: string;
  name: string;
  kind: string;
  parentKey?: string;
  baseModel?: string;
  license: string;
  owner: string;
  artifactCids: string[];
  architecture: { type: string; parameters: number; contextLength?: number };
  evaluation?: { before: { loss: number }; after: { loss: number }; improved: boolean; simulated?: boolean };
  verification: { status: string; details?: string };
  simulatedTraining?: boolean;
  hub?: { repoId: string; url: string };
  adapterCid?: string;
  datasetCid?: string;
}

export interface WorldAgent {
  id: string;
  name: string;
  role: string;
  description: string;
  owner: string;
  modelKey?: string;
  islandId: string;
  status: string;
  budget: { limitMicros: number; spentMicros: number };
  tasksCompleted: number;
  tasksFailed: number;
  createdAt: string;
  lastActiveAt: string;
  simulated: true;
}

export interface WorldTask {
  id: string;
  agentId: string;
  kind: string;
  title: string;
  status: string;
  costMicros: number;
  result: string;
  error?: string;
  createdAt: string;
  createdAtLabel?: string;
}

export interface WorldState {
  generatedAt: string;
  stats: Record<string, number>;
  models: WorldModel[];
  agents: WorldAgent[];
  agentTasks: WorldTask[];
  activity: WorldActivityEvent[];
  activityIntegrity: { ok: boolean; events: number };
  collections: Array<{ id: string; name: string; records: unknown[]; versions: unknown[] }>;
  experiments: { specs: unknown[]; runs: unknown[] };
  contributions: Array<{ id: string; status: string; author: string; kind: string; rewardMicros?: number }>;
  ledger: { totals: Record<string, number>; balances: Record<string, number> };
  servers: Array<{ modelKey: string; status: string; url?: string; lastError?: string }>;
  anchor: {
    enabled: boolean;
    programId?: string;
    mirror: Array<{ modelKey: string; modelAddress: string; verified: boolean }>;
    batches?: Array<{ batchId: string; batchAddress?: string; verified: boolean; merkleRoot: string; sequence?: number }>;
    attestations?: Array<{ contributionId: string; attestationAddress?: string; verified: boolean }>;
    agents?: Array<{
      agentId: string;
      policyAddress?: string;
      registerSignature?: string;
      statusSignature?: string;
      onchainSpentMicros?: number;
      onchainStatus?: "active" | "dormant";
      onchainTasksCompleted?: number;
      onchainTasksFailed?: number;
      verified: boolean;
      error?: string;
    }>;
  };
  capabilities: { loraRunner: boolean; huggingFaceExport: boolean };
  world: {
    islands: WorldIsland[];
    settlements: WorldSettlement[];
    edges: WorldEdge[];
    generatedAt: string;
  };
}

export interface SceneStats {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  programs: number;
  islands: number;
  settlements: number;
  vegetationInstances: number;
  edges: number;
  /** performance.memory (Chromium only) */
  jsHeapMb: number | null;
}
