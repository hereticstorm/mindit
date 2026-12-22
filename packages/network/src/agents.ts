import { usdToMicros, userAccount, type Ledger } from "@mindit/ledger";
import type { ActivityLog } from "./activity";
import type { ModelRegistry } from "./genome";
import { newId, readJsonFile, sha256, writeJsonFile } from "./store";

export type AgentStatus = "active" | "running" | "dormant";

export interface AgentBudget {
  limitMicros: number;
  spentMicros: number;
}

export interface Agent {
  id: string;
  name: string;
  role: string;
  description: string;
  owner: string;
  modelKey?: string;
  /** island this agent settles on (model family, or "free-agents") */
  islandId: string;
  status: AgentStatus;
  budget: AgentBudget;
  tasksCompleted: number;
  tasksFailed: number;
  createdAt: string;
  lastActiveAt: string;
  /** agents run bounded local sandbox work; never real spending */
  simulated: true;
}

export type AgentTaskKind = "inference" | "contribution" | "maintenance";

export interface AgentTask {
  id: string;
  agentId: string;
  kind: AgentTaskKind;
  title: string;
  status: "completed" | "failed";
  costMicros: number;
  result: string;
  error?: string;
  createdAt: string;
  completedAt: string;
  simulated: true;
}

interface AgentsFile {
  version: 1;
  agents: Agent[];
  tasks: AgentTask[];
}

export interface AgentRuntimeDeps {
  activity: ActivityLog;
  ledger?: Ledger;
  registry?: ModelRegistry;
  submitContribution?: (content: string, author: string) => { id: string; status: string };
  validateContribution?: (id: string) => { id: string; status: string; reviewNotes?: string };
}

const MAX_AGENT_BUDGET_MICROS = usdToMicros(5);
const CREATOR_SHARE_BPS = 2000;

/**
 * Persistent sandbox agents. An Agent is a distinct entity from a model
 * version: it references a registered model (optional), has a bounded compute
 * budget, runs local simulated tasks, and can go dormant / be reactivated.
 * Nothing here spends real money or calls a network.
 */
export class AgentRuntime {
  private data: AgentsFile;

  constructor(
    private readonly filePath: string,
    private readonly deps: AgentRuntimeDeps,
  ) {
    this.data = readJsonFile<AgentsFile>(filePath, { version: 1, agents: [], tasks: [] });
  }

  private save(): void {
    writeJsonFile(this.filePath, this.data);
  }

  list(): Agent[] {
    return [...this.data.agents].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  tasks(agentId?: string): AgentTask[] {
    const items = agentId ? this.data.tasks.filter((task) => task.agentId === agentId) : this.data.tasks;
    return [...items].reverse();
  }

  get(agentId: string): Agent {
    const agent = this.data.agents.find((item) => item.id === agentId);
    if (!agent) throw new Error(`agent not found: ${agentId}`);
    return agent;
  }

  register(input: {
    name: string;
    role?: string;
    description?: string;
    modelKey?: string;
    budgetUsd?: number;
    owner?: string;
    id?: string;
  }): Agent {
    const name = input.name.trim();
    if (name.length < 2) throw new Error("agent name is too short");
    if (this.data.agents.some((agent) => agent.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(`an agent named "${name}" already exists`);
    }
    if (input.modelKey && this.deps.registry && !this.deps.registry.has(input.modelKey)) {
      throw new Error(`unknown model version: ${input.modelKey}`);
    }
    const budgetMicros = usdToMicros(input.budgetUsd ?? 0.5);
    if (!Number.isInteger(budgetMicros) || budgetMicros < usdToMicros(0.01) || budgetMicros > MAX_AGENT_BUDGET_MICROS) {
      throw new Error("agent budget must be between $0.01 and $5.00 (sandbox)");
    }
    const model = input.modelKey && this.deps.registry ? this.deps.registry.get(input.modelKey) : undefined;
    const now = new Date().toISOString();
    const agent: Agent = {
      id: input.id ?? newId("agt"),
      name,
      role: input.role?.trim() || "research agent",
      description: input.description?.trim() || `sandbox agent ${name}`,
      owner: input.owner?.trim() || "you",
      modelKey: input.modelKey,
      islandId: model ? `family:${model.family}` : "community:free-agents",
      status: "active",
      budget: { limitMicros: budgetMicros, spentMicros: 0 },
      tasksCompleted: 0,
      tasksFailed: 0,
      createdAt: now,
      lastActiveAt: now,
      simulated: true,
    };

    // grant the sandbox budget to the agent's ledger account (simulated credit)
    if (this.deps.ledger && !this.deps.ledger.transactions({ account: userAccount(agent.id) }).length) {
      this.deps.ledger.topUp({
        userId: `agent:${agent.id}`,
        amountMicros: budgetMicros,
        idempotencyKey: `agent:${agent.id}:budget`,
        description: `sandbox compute budget for agent ${agent.name}`,
        meta: { simulated: true, agentId: agent.id },
      });
    }

    this.data.agents.push(agent);
    this.save();
    this.deps.activity.append({
      type: "agent.registered",
      origin: "simulated",
      actor: { kind: "agent", id: agent.id, label: agent.name },
      target: agent.modelKey ? { kind: "model", id: agent.modelKey } : undefined,
      summary: `agent ${agent.name} registered with a $${(budgetMicros / 1_000_000).toFixed(2)} sandbox budget`,
      data: { agentId: agent.id, modelKey: agent.modelKey ?? null, budgetMicros, islandId: agent.islandId },
    });
    return agent;
  }

  setDormant(agentId: string, reason = "idle"): Agent {
    const agent = this.get(agentId);
    if (agent.status === "dormant") return agent;
    agent.status = "dormant";
    agent.lastActiveAt = new Date().toISOString();
    this.save();
    this.deps.activity.append({
      type: "agent.dormant",
      origin: "simulated",
      actor: { kind: "agent", id: agent.id, label: agent.name },
      summary: `agent ${agent.name} went dormant (${reason})`,
      data: { agentId: agent.id, reason },
    });
    return agent;
  }

  reactivate(agentId: string): Agent {
    const agent = this.get(agentId);
    if (agent.status !== "dormant") return agent;
    agent.status = "active";
    agent.lastActiveAt = new Date().toISOString();
    this.save();
    this.deps.activity.append({
      type: "agent.reactivated",
      origin: "simulated",
      actor: { kind: "agent", id: agent.id, label: agent.name },
      summary: `agent ${agent.name} reactivated`,
      data: { agentId: agent.id },
    });
    return agent;
  }

  /**
   * run one bounded, sandboxed task. task work is deterministic local simulation
   * (or a real contribution submission for kind="contribution"); inference and
   * other costs are debited from the agent's ledger account with an idempotent key.
   */
  runTask(agentId: string, input: { kind: AgentTaskKind; title: string; note?: string; costMicros?: number }): { agent: Agent; task: AgentTask } {
    const agent = this.get(agentId);
    if (agent.status === "dormant") throw new Error(`agent ${agent.name} is dormant; reactivate it first`);
    if (!["inference", "contribution", "maintenance"].includes(input.kind)) throw new Error(`unknown task kind: ${input.kind}`);
    const title = input.title.trim();
    if (title.length < 2) throw new Error("task title is too short");

    const now = new Date().toISOString();
    const taskId = newId("tsk");
    this.deps.activity.append({
      type: "agent.task.started",
      origin: "simulated",
      actor: { kind: "agent", id: agent.id, label: agent.name },
      summary: `agent ${agent.name} started ${input.kind} task: ${title}`,
      data: { agentId: agent.id, taskId, kind: input.kind, simulated: true },
    });

    agent.status = "running";
    agent.lastActiveAt = now;
    this.save();

    const finish = (task: AgentTask): { agent: Agent; task: AgentTask } => {
      this.data.tasks.push(task);
      if (task.status === "completed") agent.tasksCompleted += 1;
      else agent.tasksFailed += 1;
      if (agent.status !== "dormant") agent.status = "active";
      agent.lastActiveAt = task.completedAt;
      this.save();
      this.deps.activity.append({
        type: task.status === "completed" ? "agent.task.completed" : "agent.task.failed",
        origin: "simulated",
        actor: { kind: "agent", id: agent.id, label: agent.name },
        target: agent.modelKey ? { kind: "model", id: agent.modelKey } : undefined,
        summary:
          task.status === "completed"
            ? `agent ${agent.name} completed ${input.kind}: ${title}${task.costMicros > 0 ? ` (${task.costMicros} µ$ simulated compute)` : ""}`
            : `agent ${agent.name} failed ${input.kind}: ${title} — ${task.error}`,
        data: { agentId: agent.id, taskId, kind: input.kind, costMicros: task.costMicros, modelKey: agent.modelKey ?? null, simulated: true },
      });
      return { agent, task };
    };

    try {
      if (input.kind === "maintenance") {
        const result = `checked ${this.deps.registry ? this.deps.registry.list().length : 0} model versions and refreshed local indexes (sandbox)`;
        return finish({
          id: taskId, agentId, kind: input.kind, title, status: "completed", costMicros: 0,
          result, createdAt: now, completedAt: new Date().toISOString(), simulated: true,
        });
      }

      if (input.kind === "contribution") {
        if (!this.deps.submitContribution || !this.deps.validateContribution) throw new Error("contribution service is not available");
        const content = input.note?.trim() || `${agent.name} (${agent.role}): ${title}.`;
        const submitted = this.deps.submitContribution(content, `agent:${agent.name}`);
        const validated = this.deps.validateContribution(submitted.id);
        if (validated.status === "validated") {
          return finish({
            id: taskId, agentId, kind: input.kind, title, status: "completed", costMicros: 0,
            result: `submitted contribution ${submitted.id} — validated, awaiting human review`,
            createdAt: now, completedAt: new Date().toISOString(), simulated: true,
          });
        }
        return finish({
          id: taskId, agentId, kind: input.kind, title, status: "failed", costMicros: 0,
          result: `contribution ${submitted.id} rejected by checks`,
          error: validated.reviewNotes ?? "rejected by quality checks",
          createdAt: now, completedAt: new Date().toISOString(), simulated: true,
        });
      }

      // inference (sandbox): debit the agent's budget through the idempotent ledger
      const costMicros = Math.max(1, Math.round(input.costMicros ?? usdToMicros(Number(process.env.MINDIT_AGENT_INFERENCE_COST_USD ?? 0.0005))));
      const remaining = agent.budget.limitMicros - agent.budget.spentMicros;
      if (costMicros > remaining) {
        const task: AgentTask = {
          id: taskId, agentId, kind: input.kind, title, status: "failed", costMicros: 0,
          result: "budget exhausted",
          error: `sandbox budget exhausted (remaining ${remaining} µ$, needed ${costMicros} µ$)`,
          createdAt: now, completedAt: new Date().toISOString(), simulated: true,
        };
        this.setDormant(agentId, "sandbox budget exhausted");
        return finish(task);
      }
      const model = agent.modelKey && this.deps.registry ? this.deps.registry.get(agent.modelKey) : undefined;
      const creatorBps = model && model.owner !== "mindit" ? CREATOR_SHARE_BPS : 0;
      if (this.deps.ledger) {
        this.deps.ledger.recordUsage({
          userId: `agent:${agent.id}`,
          amountMicros: costMicros,
          idempotencyKey: `agent-task:${taskId}`,
          modelId: model && creatorBps > 0 ? model.key : undefined,
          creatorShareBps: creatorBps || undefined,
          description: `sandbox inference by agent ${agent.name}${model ? ` · ${model.key}` : ""}`,
          ref: taskId,
          meta: { simulated: true, agentId: agent.id, kind: "agent.inference", modelKey: agent.modelKey ?? null },
        });
      }
      agent.budget.spentMicros += costMicros;
      const digest = sha256(`${taskId}:${agent.id}:${title}`).slice(0, 12);
      const result = `sandbox inference on ${agent.modelKey ?? "no model"}: "${title}" → result ${digest} (${costMicros} µ$ debited from budget)`;
      return finish({
        id: taskId, agentId, kind: input.kind, title, status: "completed", costMicros,
        result, createdAt: now, completedAt: new Date().toISOString(), simulated: true,
      });
    } catch (error) {
      return finish({
        id: taskId, agentId, kind: input.kind, title, status: "failed", costMicros: 0,
        result: "task failed",
        error: error instanceof Error ? error.message : "task failed",
        createdAt: now, completedAt: new Date().toISOString(), simulated: true,
      });
    }
  }
}
