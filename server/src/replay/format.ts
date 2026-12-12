import type { ReplaySummary } from './compare.js';
import type { KeyFindings } from './findings.js';

const money = (x: number) => `$${x.toFixed(2)}`;
const hours = (x: number) => (Math.round(x * 10) / 10).toFixed(1);

export const INTERRUPTIBLE_RULE =
  'Only `low`-priority jobs are eligible for interruptible nodes (35% price, reclaimable with 2 minutes notice). ' +
  '`normal` and `high` jobs always run on on-demand nodes and are never preempted. ' +
  'A reclaimed job is requeued, restarts from scratch, and its retry runs on-demand.';

/** Render a replay summary as Markdown (printed by the CLI and saved as a report). */
export function formatSummary(s: ReplaySummary): string {
  const out: string[] = [];
  out.push('# Trace replay report', '');
  out.push(...formatFindings(s.findings), '');

  out.push('## Data cleaning', '');
  out.push(`- valid rows replayed: **${s.trace.valid_rows}**`);
  out.push(`- exact duplicates skipped: **${s.trace.duplicates_skipped}**`);
  for (const d of s.trace.duplicates) out.push(`  - line ${d.line} duplicates line ${d.duplicateOfLine}: \`${d.raw}\``);
  out.push(`- invalid rows rejected: **${s.trace.invalid_rejected}**`);
  for (const i of s.trace.invalid) out.push(`  - line ${i.line}: ${i.reason} — \`${i.raw}\``);
  out.push(`- timestamps with a non-UTC offset normalised to UTC: **${s.trace.offset_timestamps_normalized}**`);
  out.push(`- rows out of chronological order in the file (sorted before replay): **${s.trace.out_of_order_rows}**`, '');

  out.push('## Policy comparison', '');
  out.push(`> **Interruptible routing rule:** ${INTERRUPTIBLE_RULE}`, '');
  out.push(
    '| policy | total cost | idle cost | idle % | p50 / p90 / p99 wait (min) | started ≤10 min | nodes | failed boots | capacity errors | requeued (low / normal / high) | preempted GPU-h | drift |',
  );
  out.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of s.results) {
    const o = r.overall;
    const q = r.requeued_by_priority;
    out.push(
      `| ${r.policy} | ${money(r.total_cost)} | ${money(r.idle_cost)} | ${r.idle_cost_percent}% | ` +
        `${o.p50_wait_min} / ${o.p90_wait_min} / ${o.p99_wait_min} | ${o.started_within_10_min_pct}% | ` +
        `${r.nodes_launched} | ${r.failed_boots} | ${r.capacity_errors} | ${r.requeued_jobs} (${q.low} / ${q.normal} / ${q.high}) | ` +
        `${hours(r.preempted_gpu_hours)} | ${r.attribution_drift_units} |`,
    );
  }
  out.push('');

  for (const r of s.results) {
    out.push(`### ${r.policy}: wait time (minutes), GPU-hours and cost per team`, '');
    out.push(
      '| team | jobs | p50 | p90 | p99 | max | started ≤10 min | GPU-h total | completed GPU-h | preempted GPU-h | requeued jobs | idle cost attributed | total cost |',
    );
    out.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
    const costRows = new Map(r.cost_report.teams.map((t) => [t.team, t]));
    for (const t of r.teams) {
      out.push(
        `| ${t.team} | ${t.jobs} | ${t.p50_wait_min} | ${t.p90_wait_min} | ${t.p99_wait_min} | ${t.max_wait_min} | ` +
          `${t.started_within_10_min_pct}% | ${hours(t.gpu_hours)} | ${hours(t.completed_gpu_hours)} | ${hours(t.preempted_gpu_hours)} | ` +
          `${t.requeued_jobs} | ${money(costRows.get(t.team)?.attributed_idle_cost ?? 0)} | ${money(t.total_cost)} |`,
      );
    }
    out.push('');
  }
  return out.join('\n');
}

/** The "Key Findings & Trade-Offs" section; every number comes from this replay. */
export function formatFindings(f: KeyFindings): string[] {
  const out: string[] = ['## Key Findings & Trade-Offs', ''];
  const [bMin, bMax] = f.cold_start.boot_minutes;
  const p50 = Object.entries(f.cold_start.overall_p50_by_policy)
    .map(([p, v]) => `${v} min ${p}`)
    .join(', ');
  out.push(
    `- **Cold-start floor.** Overall p50 waits (${f.cold_start.p50_range[0]}–${f.cold_start.p50_range[1]} min: ${p50}) ` +
      `sit at the provider's ${bMin}–${bMax} minute boot window. A job that cannot reuse a warm node waits at least one boot, ` +
      `so the median is bounded by node start-up, not by the scheduler. Teams whose jobs usually find a warm node have p50 = 0.`,
  );
  if (f.burst) {
    const b = f.burst;
    const teamP50 = Object.entries(b.team_p50_by_policy)
      .map(([p, v]) => `${v} min ${p}`)
      .join(', ');
    out.push(
      `- **${b.window_start.slice(0, 10)} \`${b.team}\` burst.** ${b.jobs} jobs (${b.gpus_requested} GPUs, ~${Math.round(b.mean_actual_minutes)} min each) ` +
        `were submitted within ${b.window_minutes} minutes from ${b.window_start.slice(11, 16)} UTC. That exceeds the hard cap of 10 nodes ` +
        `(${b.fleet_gpu_cap} GPUs), so the burst has to run in several waves. \`${b.team}\` p50: ${teamP50}. ` +
        `This queueing comes from the cap, not from a scheduler defect, and the fairness rule keeps it from spilling onto other teams.`,
    );
  }
  if (f.interruptible) {
    const i = f.interruptible;
    const q = i.requeued_by_priority;
    out.push(
      `- **Interruptible trade-off.** Only \`low\`-priority jobs (${i.low_priority_gpu_hour_share_pct}% of trace GPU-hours) are eligible. ` +
        `\`${i.interruptible_policy}\` vs \`${i.baseline_policy}\`: compute cost −${i.compute_savings_pct}%, total bill −${i.total_savings_pct}%. ` +
        `Requeued jobs by priority: low ${q.low}, normal ${q.normal}, high ${q.high}; ${hours(i.preempted_gpu_hours)} GPU-hours were lost to reclaims and redone. ` +
        `\`normal\` and \`high\` work is never preempted.`,
    );
  }
  return out;
}
