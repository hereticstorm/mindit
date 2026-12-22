import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { newId, sha256 } from "./store";

export type ActivityOrigin = "live" | "simulated";

export interface ActivityActor {
  kind: "model" | "agent" | "user" | "human" | "system";
  id: string;
  label?: string;
}

export type ActivityType =
  | "model.registered"
  | "model.verified"
  | "training.completed"
  | "inference.completed"
  | "contribution.submitted"
  | "contribution.accepted"
  | "ledger.settlement"
  | "agent.registered"
  | "agent.task.started"
  | "agent.task.completed"
  | "agent.task.failed"
  | "agent.dormant"
  | "agent.reactivated"
  | "system.demo_reset";

export interface ActivityEvent {
  seq: number;
  id: string;
  ts: string;
  type: ActivityType;
  /** live = a real operation in mindit; simulated = bounded local agent sandbox */
  origin: ActivityOrigin;
  actor: ActivityActor;
  target?: { kind: string; id: string };
  summary: string;
  data?: Record<string, unknown>;
  prev: string;
  hash: string;
}

export interface ActivityInput {
  type: ActivityType;
  origin?: ActivityOrigin;
  actor: ActivityActor;
  target?: { kind: string; id: string };
  summary: string;
  data?: Record<string, unknown>;
}

/**
 * append-only, hash-linked, replayable activity log (JSONL).
 * each event commits to the previous event's hash so tampering is detectable.
 */
export class ActivityLog {
  private events: ActivityEvent[] = [];

  constructor(private readonly filePath: string) {
    if (existsSync(filePath)) {
      for (const line of readFileSync(filePath, "utf8").split("\n")) {
        if (!line.trim()) continue;
        try {
          this.events.push(JSON.parse(line) as ActivityEvent);
        } catch {
          // ignore corrupt tail
        }
      }
    }
  }

  append(input: ActivityInput): ActivityEvent {
    const prev = this.events.at(-1)?.hash ?? "genesis";
    const base = {
      seq: this.events.length + 1,
      id: newId("evt"),
      ts: new Date().toISOString(),
      type: input.type,
      origin: input.origin ?? "live",
      actor: input.actor,
      ...(input.target ? { target: input.target } : {}),
      summary: input.summary,
      ...(input.data ? { data: input.data } : {}),
    };
    const hash = sha256(`${prev}:${JSON.stringify(base)}`);
    const event: ActivityEvent = { ...base, prev, hash };
    mkdirSync(dirname(this.filePath), { recursive: true });
    appendFileSync(this.filePath, `${JSON.stringify(event)}\n`);
    this.events.push(event);
    return event;
  }

  /** newest first */
  list(filter: { limit?: number; type?: ActivityType; origin?: ActivityOrigin; actorId?: string; targetId?: string } = {}): ActivityEvent[] {
    let items = [...this.events].reverse();
    if (filter.type) items = items.filter((event) => event.type === filter.type);
    if (filter.origin) items = items.filter((event) => event.origin === filter.origin);
    if (filter.actorId) items = items.filter((event) => event.actor.id === filter.actorId);
    if (filter.targetId) items = items.filter((event) => event.target?.id === filter.targetId);
    return filter.limit ? items.slice(0, filter.limit) : items;
  }

  count(): number {
    return this.events.length;
  }

  verify(): { ok: boolean; events: number; brokenAt?: number } {
    let prev = "genesis";
    for (const event of this.events) {
      if (event.prev !== prev) return { ok: false, events: this.events.length, brokenAt: event.seq };
      const { hash, prev: _prev, ...base } = event;
      void _prev;
      if (sha256(`${prev}:${JSON.stringify(base)}`) !== hash) {
        return { ok: false, events: this.events.length, brokenAt: event.seq };
      }
      prev = hash;
    }
    return { ok: true, events: this.events.length };
  }
}
