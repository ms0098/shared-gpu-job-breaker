import type { ReplaySummary } from './compare.js';

const money = (x: number) => `$${x.toFixed(2)}`;

/** Render a replay summary as Markdown (printed by the CLI and saved as a report). */
export function formatSummary(s: ReplaySummary): string {
  const out: string[] = [];
  out.push('# Trace replay report', '');
  out.push('## Data cleaning', '');
  out.push(`- valid rows replayed: **${s.trace.valid_rows}**`);
  out.push(`- exact duplicates skipped: **${s.trace.duplicates_skipped}**`);
  for (const d of s.trace.duplicates) out.push(`  - line ${d.line} duplicates line ${d.duplicateOfLine}: \`${d.raw}\``);
  out.push(`- invalid rows rejected: **${s.trace.invalid_rejected}**`);
  for (const i of s.trace.invalid) out.push(`  - line ${i.line}: ${i.reason} — \`${i.raw}\``);
  out.push(`- timestamps with a non-UTC offset normalised to UTC: **${s.trace.offset_timestamps_normalized}**`);
  out.push(`- rows out of chronological order in the file (sorted before replay): **${s.trace.out_of_order_rows}**`, '');

  out.push('## Policy comparison', '');
  out.push(
    '| policy | total cost | idle cost | idle % | p50 / p90 / p99 wait (min) | started ≤10 min | nodes | failed boots | capacity errors | requeued | drift |',
  );
  out.push('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of s.results) {
    const o = r.overall;
    out.push(
      `| ${r.policy} | ${money(r.total_cost)} | ${money(r.idle_cost)} | ${r.idle_cost_percent}% | ` +
        `${o.p50_wait_min} / ${o.p90_wait_min} / ${o.p99_wait_min} | ${o.started_within_10_min_pct}% | ` +
        `${r.nodes_launched} | ${r.failed_boots} | ${r.capacity_errors} | ${r.requeued_jobs} | ${r.attribution_drift_units} |`,
    );
  }
  out.push('');

  for (const r of s.results) {
    out.push(`### ${r.policy}: wait time and cost per team (minutes)`, '');
    out.push('| team | jobs | p50 | p90 | p99 | max | started ≤10 min | gpu-hours | idle cost attributed | total cost |');
    out.push('|---|---|---|---|---|---|---|---|---|---|');
    const costRows = new Map(r.cost_report.teams.map((t) => [t.team, t]));
    for (const t of r.teams) {
      const c = costRows.get(t.team);
      out.push(
        `| ${t.team} | ${t.jobs} | ${t.p50_wait_min} | ${t.p90_wait_min} | ${t.p99_wait_min} | ${t.max_wait_min} | ` +
          `${t.started_within_10_min_pct}% | ${c?.gpu_hours ?? 0} | ${money(c?.attributed_idle_cost ?? 0)} | ${money(t.total_cost)} |`,
      );
    }
    out.push('');
  }
  return out.join('\n');
}
