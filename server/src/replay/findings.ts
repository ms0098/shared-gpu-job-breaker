import { PROVIDER_LIMITS as L } from '../provider/limits.js';
import { NODE_TYPES } from '../provider/catalog.js';
import type { PolicyResult } from './replayRunner.js';
import type { ParsedTrace, TraceRow } from './traceParser.js';
import { round } from './stats.js';

/**
 * Key findings, computed from the trace and the replay results (never hard-coded),
 * so the report stays true if the trace, seed or scheduler change.
 */
export interface KeyFindings {
  cold_start: {
    boot_minutes: [number, number];
    overall_p50_by_policy: Record<string, number>;
    p50_range: [number, number];
  };
  burst: {
    team: string;
    jobs: number;
    gpus_requested: number;
    window_start: string;
    window_minutes: number;
    mean_actual_minutes: number;
    fleet_gpu_cap: number;
    team_p50_by_policy: Record<string, number>;
  } | null;
  interruptible: {
    eligible_priority: 'low';
    low_priority_gpu_hour_share_pct: number;
    baseline_policy: string;
    interruptible_policy: string;
    compute_savings_pct: number;
    total_savings_pct: number;
    requeued_by_priority: Record<string, number>;
    preempted_gpu_hours: number;
  } | null;
}

const BURST_WINDOW_MIN = 5;

export function computeFindings(trace: ParsedTrace, results: PolicyResult[]): KeyFindings {
  const p50s = Object.fromEntries(results.map((r) => [r.policy, r.overall.p50_wait_min]));
  const values = Object.values(p50s);
  return {
    cold_start: {
      boot_minutes: [L.bootMinSeconds / 60, L.bootMaxSeconds / 60],
      overall_p50_by_policy: p50s,
      p50_range: [Math.min(...values), Math.max(...values)],
    },
    burst: largestBurst(trace.rows, results),
    interruptible: interruptibleTradeOff(trace.rows, results),
  };
}

/** The most same-team submissions within any 5-minute window. */
function largestBurst(rows: TraceRow[], results: PolicyResult[]): KeyFindings['burst'] {
  let best: TraceRow[] = [];
  for (let i = 0, j = 0; i < rows.length; i++) {
    while (rows[j].submittedAt < rows[i].submittedAt - BURST_WINDOW_MIN * 60_000) j++;
    const inWindow = rows.slice(j, i + 1);
    const byTeam = new Map<string, TraceRow[]>();
    for (const r of inWindow) byTeam.set(r.team, [...(byTeam.get(r.team) ?? []), r]);
    for (const group of byTeam.values()) if (group.length > best.length) best = group;
  }
  if (best.length === 0) return null;
  const team = best[0].team;
  return {
    team,
    jobs: best.length,
    gpus_requested: best.reduce((s, r) => s + r.gpus, 0),
    window_start: new Date(best[0].submittedAt).toISOString(),
    window_minutes: BURST_WINDOW_MIN,
    mean_actual_minutes: round(best.reduce((s, r) => s + r.actualMinutes, 0) / best.length),
    fleet_gpu_cap: L.maxAliveNodes * Math.max(...NODE_TYPES.map((t) => t.gpus)),
    team_p50_by_policy: Object.fromEntries(
      results.map((r) => [r.policy, r.teams.find((t) => t.team === team)?.p50_wait_min ?? 0]),
    ),
  };
}

/** Compare the interruptible policy with the same policy on on-demand nodes only. */
function interruptibleTradeOff(rows: TraceRow[], results: PolicyResult[]): KeyFindings['interruptible'] {
  const withSpot = results.find((r) => r.config.allowInterruptible);
  if (!withSpot) return null;
  const baseline = results.find(
    (r) => !r.config.allowInterruptible && (r.config.isolationMode ?? 'shared') === (withSpot.config.isolationMode ?? 'shared'),
  );
  if (!baseline) return null;
  const gpuHours = (rs: TraceRow[]) => rs.reduce((s, r) => s + (r.gpus * r.actualMinutes) / 60, 0);
  const pct = (a: number, b: number) => round(100 * (1 - a / b), 1);
  return {
    eligible_priority: 'low',
    low_priority_gpu_hour_share_pct: round((100 * gpuHours(rows.filter((r) => r.priority === 'low'))) / gpuHours(rows), 1),
    baseline_policy: baseline.policy,
    interruptible_policy: withSpot.policy,
    compute_savings_pct: pct(withSpot.cost_report.bill.compute_cost, baseline.cost_report.bill.compute_cost),
    total_savings_pct: pct(withSpot.total_cost, baseline.total_cost),
    requeued_by_priority: withSpot.requeued_by_priority,
    preempted_gpu_hours: withSpot.preempted_gpu_hours,
  };
}
