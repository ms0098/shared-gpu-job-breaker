import { Broker } from '../broker.js';
import type { BrokerConfig } from '../config.js';
import type { CostReport } from '../billing/costReport.js';
import type { Priority } from '../domain/types.js';
import type { ParsedTrace, TraceRow } from './traceParser.js';
import { percentile, round } from './stats.js';

export interface TeamWaitStats {
  team: string;
  jobs: number;
  p50_wait_min: number;
  p90_wait_min: number;
  p99_wait_min: number;
  max_wait_min: number;
  started_within_10_min_pct: number;
  total_cost: number;
  gpu_hours: number;
  completed_gpu_hours: number;
  preempted_gpu_hours: number;
  requeued_jobs: number;
}

type WaitStats = Omit<TeamWaitStats, 'team' | 'total_cost' | 'gpu_hours' | 'completed_gpu_hours' | 'preempted_gpu_hours' | 'requeued_jobs'>;

export interface PolicyResult {
  policy: string;
  config: Partial<BrokerConfig>;
  teams: TeamWaitStats[];
  overall: WaitStats;
  total_cost: number;
  idle_cost: number;
  idle_cost_percent: number;
  nodes_launched: number;
  failed_boots: number;
  capacity_errors: number;
  requeued_jobs: number;
  /** Requeued jobs by priority: shows that only low-priority work is ever preempted. */
  requeued_by_priority: Record<Priority, number>;
  preempted_gpu_hours: number;
  /** Sum of team totals minus the provider bill, in cost units. Must be 0. */
  attribution_drift_units: number;
  cost_report: CostReport;
}

/**
 * Replay a cleaned trace through a fresh in-memory broker. Each submission is made at
 * its own simulated time: the clock is advanced to it first (firing every earlier event
 * in order), then the clock runs until every job has finished and every node is reaped.
 */
export function runReplay(trace: ParsedTrace, policy: string, config: Partial<BrokerConfig>): PolicyResult {
  const rows = trace.rows;
  if (rows.length === 0) throw new Error('Trace has no valid rows');
  const broker = new Broker({ startAtMs: rows[0].submittedAt, config });
  try {
    broker.db.transaction(() => {
      for (const row of rows) {
        broker.clock.advanceTo(row.submittedAt);
        broker.submit(toSubmit(row));
      }
      broker.clock.runUntilIdle();
    })();
    return summarize(broker, policy, config);
  } finally {
    broker.close();
  }
}

function toSubmit(row: TraceRow) {
  return {
    team: row.team,
    gpus: row.gpus,
    estimatedMinutes: row.estimatedMinutes,
    priority: row.priority,
    idempotencyKey: row.idempotencyKey,
    actualMinutes: row.actualMinutes,
    outcome: row.outcome,
  };
}

function waitStats(waits: number[]): WaitStats {
  return {
    jobs: waits.length,
    p50_wait_min: round(percentile(waits, 50)),
    p90_wait_min: round(percentile(waits, 90)),
    p99_wait_min: round(percentile(waits, 99)),
    max_wait_min: round(Math.max(0, ...waits)),
    started_within_10_min_pct: waits.length ? round((100 * waits.filter((w) => w <= 10).length) / waits.length) : 0,
  };
}

function summarize(broker: Broker, policy: string, config: Partial<BrokerConfig>): PolicyResult {
  const jobs = broker.allJobs();
  const unfinished = jobs.filter((j) => j.status === 'queued' || j.status === 'running');
  if (unfinished.length > 0) throw new Error(`${unfinished.length} jobs did not finish during replay`);

  const waitsByTeam = new Map<string, number[]>();
  for (const j of jobs) {
    const wait = ((j.firstStartedAt ?? j.endedAt!) - j.submittedAt) / 60_000;
    waitsByTeam.set(j.team, [...(waitsByTeam.get(j.team) ?? []), wait]);
  }

  const report = broker.costReport();
  const costByTeam = new Map(report.teams.map((t) => [t.team, t]));
  const teams = [...waitsByTeam.keys()].sort().map((team) => {
    const c = costByTeam.get(team);
    return {
      team,
      ...waitStats(waitsByTeam.get(team)!),
      total_cost: c?.total_cost ?? 0,
      gpu_hours: c?.gpu_hours ?? 0,
      completed_gpu_hours: c?.completed_gpu_hours ?? 0,
      preempted_gpu_hours: c?.preempted_gpu_hours ?? 0,
      requeued_jobs: c?.requeued_jobs ?? 0,
    };
  });
  const requeuedByPriority: Record<Priority, number> = { low: 0, normal: 0, high: 0 };
  for (const j of jobs) if (j.requeues > 0) requeuedByPriority[j.priority]++;

  const nodes = broker.provider.listNodes();
  const teamUnits = report.teams.reduce((s, t) => s + t.total_cost_units, 0);
  return {
    policy,
    config,
    teams,
    overall: waitStats([...waitsByTeam.values()].flat()),
    total_cost: report.bill.total_cost,
    idle_cost: report.bill.idle_cost,
    idle_cost_percent: report.bill.idle_cost_percent,
    nodes_launched: nodes.length,
    failed_boots: nodes.filter((n) => n.status === 'failed').length,
    capacity_errors: broker.capacityErrors(),
    requeued_jobs: jobs.filter((j) => j.requeues > 0).length,
    requeued_by_priority: requeuedByPriority,
    preempted_gpu_hours: report.bill.preempted_gpu_hours,
    attribution_drift_units: teamUnits - broker.providerBillUnits(),
    cost_report: report,
  };
}
