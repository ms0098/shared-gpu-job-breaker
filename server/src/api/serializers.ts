import type { BrokerNode, Job } from '../domain/types.js';

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

/** Public JSON shape of a job (snake_case, ISO timestamps). */
export function jobJson(j: Job, now: number) {
  const waitEnd = j.firstStartedAt ?? j.endedAt ?? now;
  return {
    id: j.id,
    idempotency_key: j.idempotencyKey,
    team: j.team,
    gpus: j.gpus,
    estimated_minutes: j.estimatedMinutes,
    actual_minutes: j.actualMinutes,
    priority: j.priority,
    status: j.status,
    node_id: j.nodeId,
    submitted_at: iso(j.submittedAt),
    started_at: iso(j.firstStartedAt),
    ends_at: iso(j.endsAt),
    ended_at: iso(j.endedAt),
    wait_minutes: Math.round(((waitEnd - j.submittedAt) / 60_000) * 10) / 10,
    requeues: j.requeues,
  };
}

/** Public JSON shape of a node, with its live GPU usage. */
export function nodeJson(n: BrokerNode, usedGpus: number, now: number) {
  return {
    id: n.id,
    type: n.type,
    gpus: n.gpus,
    used_gpus: usedGpus,
    interruptible: n.interruptible,
    status: n.status,
    owner_team: n.ownerTeam,
    launched_at: iso(n.launchedAt),
    ready_at: iso(n.readyAt),
    ended_at: iso(n.endedAt),
    idle_minutes: n.idleSince === null ? null : Math.round((now - n.idleSince) / 60_000),
    alive_minutes: Math.round(((n.endedAt ?? now) - n.launchedAt) / 60_000),
  };
}
