import type { ProviderNode } from '../db/providerRepo.js';
import { RECLAIMED, type Allocation } from '../domain/types.js';
import { UNITS_PER_CENT, apportion, centsToDollars, unitsToDollars } from './money.js';
import { nodeCostUnits, overlapSeconds } from './providerBill.js';

export const UNATTRIBUTED = '(unattributed)';

export interface TeamCost {
  team: string;
  job_count: number;
  /** All GPU-hours run in the window: completed_gpu_hours + preempted_gpu_hours. */
  gpu_hours: number;
  /** GPU-hours of runs that were not cut short by a reclaim (finished, or still running). */
  completed_gpu_hours: number;
  /** GPU-hours of attempts lost when an interruptible node was reclaimed (work redone later). */
  preempted_gpu_hours: number;
  /** Jobs that had at least one run cut short by a reclaim in the window. */
  requeued_jobs: number;
  compute_cost: number;
  attributed_idle_cost: number;
  total_cost: number;
  /** Exact integer cost units (1 dollar = 3.6e9 units): lets tests check zero drift. */
  total_cost_units: number;
}

export interface CostReport {
  window: { start: string; end: string };
  teams: TeamCost[];
  bill: {
    total_cost: number;
    total_cost_units: number;
    compute_cost: number;
    idle_cost: number;
    idle_cost_percent: number;
    node_count: number;
    preempted_gpu_hours: number;
    requeued_jobs: number;
  };
}

interface TeamAcc {
  jobs: Set<string>;
  requeued: Set<string>;
  gpuSeconds: number;
  preemptedGpuSeconds: number;
  computeUnits: number;
  idleUnits: number;
}

/**
 * Cost attribution.
 *
 *  - compute cost: a job pays its share of the node's price (gpus / node gpus) for the
 *    seconds it ran inside the window.
 *  - idle cost on a node (boot time, idle time, unused GPUs, the 10-minute minimum) is
 *    split between the teams that ran on that node in the window, in proportion to their
 *    compute cost there: whoever caused the node to exist pays for its waste.
 *  - nodes nobody ran on in the window (failed boots, nodes idling out) are shared by
 *    all teams in proportion to their compute in the window. If no team ran anything,
 *    the cost is reported as "(unattributed)" so the sum still equals the bill.
 *
 * Everything is integer cost units, apportioned with largest-remainder, so the sum of
 * team totals equals the provider bill exactly.
 */
export function buildCostReport(
  nodes: ProviderNode[],
  allocations: Allocation[],
  start: number,
  end: number,
  now: number,
): CostReport {
  const teams = new Map<string, TeamAcc>();
  const acc = (team: string): TeamAcc => {
    let a = teams.get(team);
    if (!a) teams.set(team, (a = { jobs: new Set(), requeued: new Set(), gpuSeconds: 0, preemptedGpuSeconds: 0, computeUnits: 0, idleUnits: 0 }));
    return a;
  };

  const allocsByNode = new Map<string, Allocation[]>();
  for (const a of allocations) {
    const list = allocsByNode.get(a.nodeId) ?? [];
    list.push(a);
    allocsByNode.set(a.nodeId, list);
  }

  let billUnits = 0;
  let computeTotal = 0;
  let orphanIdle = 0;

  for (const node of nodes) {
    const nodeUnits = nodeCostUnits(node, start, end, now);
    if (nodeUnits === 0) continue;
    billUnits += nodeUnits;

    const perGpuRate = node.rateMicroPerHour / node.gpus;
    const weights = new Map<string, number>();
    let used = 0;
    for (const a of allocsByNode.get(node.id) ?? []) {
      const secs = overlapSeconds([a.startedAt, a.endedAt ?? now], start, end);
      if (secs <= 0) continue;
      const units = perGpuRate * a.gpus * secs;
      const t = acc(a.team);
      t.jobs.add(a.jobId);
      t.gpuSeconds += a.gpus * secs;
      if (a.endReason === RECLAIMED) {
        t.preemptedGpuSeconds += a.gpus * secs;
        t.requeued.add(a.jobId);
      }
      t.computeUnits += units;
      weights.set(a.team, (weights.get(a.team) ?? 0) + units);
      used += units;
    }
    computeTotal += used;

    const idle = nodeUnits - used;
    if (weights.size === 0) {
      orphanIdle += idle;
      continue;
    }
    const names = [...weights.keys()];
    apportion(idle, names.map((n) => weights.get(n)!)).forEach((part, i) => {
      acc(names[i]).idleUnits += part;
    });
  }

  if (orphanIdle > 0) {
    const names = [...teams.keys()].filter((n) => teams.get(n)!.computeUnits > 0);
    if (names.length === 0) {
      acc(UNATTRIBUTED).idleUnits += orphanIdle;
    } else {
      apportion(orphanIdle, names.map((n) => teams.get(n)!.computeUnits)).forEach((part, i) => {
        acc(names[i]).idleUnits += part;
      });
    }
  }

  // Round to cents so displayed team totals add up to the displayed bill exactly.
  const names = [...teams.keys()].sort();
  const totalsUnits = names.map((n) => teams.get(n)!.computeUnits + teams.get(n)!.idleUnits);
  const billCents = Math.round(billUnits / UNITS_PER_CENT);
  const teamCents = apportion(billCents, totalsUnits);

  const rows: TeamCost[] = names.map((name, i) => {
    const t = teams.get(name)!;
    const gpuHours = round(t.gpuSeconds / 3600, 4);
    const preemptedHours = round(t.preemptedGpuSeconds / 3600, 4);
    const computeCents = Math.min(teamCents[i], Math.round(t.computeUnits / UNITS_PER_CENT));
    return {
      team: name,
      job_count: t.jobs.size,
      gpu_hours: gpuHours,
      // Derived from the two rounded values so completed + preempted == gpu_hours exactly.
      completed_gpu_hours: round(gpuHours - preemptedHours, 4),
      preempted_gpu_hours: preemptedHours,
      requeued_jobs: t.requeued.size,
      compute_cost: centsToDollars(computeCents),
      attributed_idle_cost: centsToDollars(teamCents[i] - computeCents),
      total_cost: centsToDollars(teamCents[i]),
      total_cost_units: totalsUnits[i],
    };
  });

  const idleUnits = billUnits - computeTotal;
  return {
    window: { start: new Date(start).toISOString(), end: new Date(end).toISOString() },
    teams: rows,
    bill: {
      total_cost: centsToDollars(billCents),
      total_cost_units: billUnits,
      compute_cost: round(unitsToDollars(computeTotal), 2),
      idle_cost: round(unitsToDollars(idleUnits), 2),
      idle_cost_percent: billUnits === 0 ? 0 : round((100 * idleUnits) / billUnits, 2),
      node_count: nodes.filter((n) => nodeCostUnits(n, start, end, now) > 0).length,
      preempted_gpu_hours: round([...teams.values()].reduce((s, t) => s + t.preemptedGpuSeconds, 0) / 3600, 4),
      requeued_jobs: [...teams.values()].reduce((s, t) => s + t.requeued.size, 0),
    },
  };
}

function round(x: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}
