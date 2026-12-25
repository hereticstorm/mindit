import type { NetworkSnapshot } from "@mindit/network";

export interface WorldProjection {
  generatedAt: string;
  islands: Array<{ id: string; name: string; kind: "family" | "community"; seed: number; models: string[]; agents: string[] }>;
  settlements: Array<Record<string, unknown> & { id: string; refId: string; kind: "model" | "agent"; name: string; islandId: string }>;
  edges: Array<{
    id: string;
    from: string;
    to: string;
    type: "lineage" | "binding" | "activity";
    simulated: boolean;
    origin?: string;
    ts?: string;
    summary?: string;
  }>;
}

export function worldSeedFrom(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 99998) + 1;
}

/**
 * Rookery projection of real Mindit state:
 *   islands     = model families + agent communities
 *   settlements = registered model versions + registered sandbox agents
 *   edges       = model lineage, agent→model bindings, live/simulated activity flows
 */
export function buildWorldProjection(snapshot: NetworkSnapshot): WorldProjection {
  const islands = new Map<string, WorldProjection["islands"][number]>();
  const ensureIsland = (id: string, name: string, kind: "family" | "community") => {
    if (!islands.has(id)) islands.set(id, { id, name, kind, seed: worldSeedFrom(id), models: [], agents: [] });
    return islands.get(id)!;
  };

  for (const model of snapshot.models) {
    ensureIsland(`family:${model.family}`, model.family, "family").models.push(model.key);
  }
  for (const agent of snapshot.agents) {
    ensureIsland(agent.islandId, agent.islandId.replace(/^(family|community):/, ""), agent.islandId.startsWith("family:") ? "family" : "community").agents.push(agent.id);
  }

  const serverByKey = new Map(snapshot.servers.map((server) => [server.modelKey, server.status]));
  const anchorModelByKey = new Map((snapshot.anchor?.mirror ?? []).map((item) => [item.modelKey, item]));
  const anchorAgentById = new Map((snapshot.anchor?.agents ?? []).map((item) => [item.agentId, item]));
  const settlements: WorldProjection["settlements"] = [
    ...snapshot.models.map((model) => ({
      id: `model:${model.key}`,
      refId: model.key,
      kind: "model" as const,
      name: model.name,
      islandId: `family:${model.family}`,
      status: model.verification.status === "verified" ? "verified" : "unverified",
      modelKey: model.key,
      modelKind: model.kind,
      parentKey: model.parentKey ?? null,
      simulated: Boolean(model.simulatedTraining),
      serving: serverByKey.get(model.key) === "running",
      parameterCount: model.architecture?.parameters ?? 0,
      improved: model.evaluation?.improved ?? null,
      anchorAddress: anchorModelByKey.get(model.key)?.modelAddress ?? null,
      anchorVerified: anchorModelByKey.get(model.key)?.verified ?? false,
    })),
    ...snapshot.agents.map((agent) => ({
      id: `agent:${agent.id}`,
      refId: agent.id,
      kind: "agent" as const,
      name: agent.name,
      islandId: agent.islandId,
      status: agent.status,
      modelKey: agent.modelKey ?? null,
      role: agent.role,
      budgetUsd: agent.budget.limitMicros / 1_000_000,
      spentUsd: agent.budget.spentMicros / 1_000_000,
      tasksCompleted: agent.tasksCompleted,
      tasksFailed: agent.tasksFailed,
      anchorPolicyAddress: anchorAgentById.get(agent.id)?.policyAddress ?? null,
      anchorVerified: anchorAgentById.get(agent.id)?.verified ?? false,
      anchorSpentMicros: anchorAgentById.get(agent.id)?.onchainSpentMicros ?? null,
      anchorStatus: anchorAgentById.get(agent.id)?.onchainStatus ?? null,
      simulated: true,
    })),
  ];

  const edges: WorldProjection["edges"] = [];
  for (const model of snapshot.models) {
    if (model.parentKey) {
      edges.push({ id: `lineage:${model.parentKey}->${model.key}`, from: `model:${model.parentKey}`, to: `model:${model.key}`, type: "lineage", simulated: false });
    }
  }
  for (const agent of snapshot.agents) {
    if (agent.modelKey) {
      edges.push({ id: `binding:${agent.id}->${agent.modelKey}`, from: `agent:${agent.id}`, to: `model:${agent.modelKey}`, type: "binding", simulated: true });
    }
  }
  const modelKeys = new Set(snapshot.models.map((model) => model.key));
  const agentIds = new Set(snapshot.agents.map((agent) => agent.id));
  for (const event of snapshot.activity.slice(0, 60)) {
    const data = event.data as Record<string, unknown> | undefined;
    const modelKey = typeof data?.modelKey === "string" ? data.modelKey : event.target?.kind === "model" ? event.target.id : undefined;
    if (!modelKey || !modelKeys.has(modelKey)) continue;
    if (!["inference.completed", "agent.task.completed", "training.completed"].includes(event.type)) continue;
    const actorId = event.actor.kind === "agent" && agentIds.has(event.actor.id) ? `agent:${event.actor.id}` : `user:${event.actor.id}`;
    edges.push({
      id: `activity:${event.id}`,
      from: actorId,
      to: `model:${modelKey}`,
      type: "activity",
      simulated: event.origin === "simulated",
      origin: event.type,
      ts: event.ts,
      summary: event.summary,
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    islands: [...islands.values()],
    settlements,
    edges: edges.slice(-80),
  };
}
