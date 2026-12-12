import type { IsolationMode, Job } from '../domain/types.js';
import { NODE_TYPES, smallestTypeFor, type NodeType } from '../provider/catalog.js';

/** What the scheduler needs to know about a node during one pass. */
export interface NodeSlot {
  id: string;
  gpus: number;
  free: number;
  status: 'ready' | 'booting';
  interruptible: boolean;
  ownerTeam: string | null;
  /** Teams running on (or reserved onto) the node right now. */
  teams: Set<string>;
}

/**
 * Only low-priority jobs go on interruptible nodes (if the feature is on), and only
 * until they are reclaimed once: a reclaimed job restarts from scratch, so its retry
 * runs on-demand to guarantee it finishes.
 */
export function wantsInterruptible(job: Job, allowInterruptible: boolean): boolean {
  return allowInterruptible && job.priority === 'low' && job.requeues === 0;
}

export function canHost(slot: NodeSlot, job: Job, mode: IsolationMode, allowInterruptible: boolean): boolean {
  if (slot.free < job.gpus) return false;
  if (slot.interruptible !== wantsInterruptible(job, allowInterruptible)) return false;
  if (mode === 'isolated') {
    // Security: never two teams on one machine at the same time. An empty ready node
    // may be reused by another team; a booting node stays with the team it was launched for.
    for (const t of slot.teams) if (t !== job.team) return false;
    if (slot.status === 'booting' && slot.ownerTeam !== job.team) return false;
  }
  return true;
}

/**
 * Best fit: the node that leaves the fewest free GPUs after placing the job.
 * Ties prefer a node already used by the same team, then the smaller node, then id.
 */
export function bestFit(slots: NodeSlot[], job: Job, mode: IsolationMode, allowInterruptible: boolean): NodeSlot | undefined {
  return slots
    .filter((s) => canHost(s, job, mode, allowInterruptible))
    .sort(
      (a, b) =>
        a.free - b.free ||
        Number(b.teams.has(job.team)) - Number(a.teams.has(job.team)) ||
        a.gpus - b.gpus ||
        a.id.localeCompare(b.id),
    )[0];
}

/**
 * Node type for a launch. `demand` is the GPUs wanted by this job plus the other
 * queued jobs that could share the node. With a hard cap of 10 nodes, packing several
 * small jobs onto one bigger node is what keeps the queue moving in a burst, and
 * per GPU gpu-l (1.06/h) is cheaper than gpu-m (1.125/h).
 */
export function chooseNodeType(job: Job, demand: number): NodeType {
  const wanted = Math.max(job.gpus, Math.min(demand, 8));
  if (wanted >= 5) return NODE_TYPES.find((t) => t.name === 'gpu-l')!;
  return smallestTypeFor(wanted);
}
