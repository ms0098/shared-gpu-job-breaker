import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compareFromCsv } from '../src/replay/compare.js';
import { runReplay } from '../src/replay/replayRunner.js';
import { parseTrace } from '../src/replay/traceParser.js';
import { percentile } from '../src/replay/stats.js';

const TRACE = readFileSync(resolve(import.meta.dirname, '../../01a_trace.csv'), 'utf8');
const HEADER = 'submitted_at,team,gpus,estimated_minutes,actual_minutes,priority,outcome';

describe('parseTrace', () => {
  it('normalises offsets to UTC and sorts chronologically', () => {
    const t = parseTrace(
      [HEADER, '2025-03-03T06:29:00+01:00,vision,2,15,51,high,succeeded', '2025-03-03T05:00:00Z,nlp,1,15,5,low,failed', '2025-03-02T22:00:00-07:00,speech,8,60,10,normal,succeeded'].join('\n'),
    );
    expect(t.rows.map((r) => new Date(r.submittedAt).toISOString())).toEqual([
      '2025-03-03T05:00:00.000Z',
      '2025-03-03T05:00:00.000Z',
      '2025-03-03T05:29:00.000Z',
    ]);
    expect(t.rows.map((r) => r.team)).toEqual(['nlp', 'speech', 'vision']); // ties keep file order
    expect(t.offsetTimestamps).toBe(2);
  });

  it('skips exact duplicates, including ones written with a different offset', () => {
    const t = parseTrace([HEADER, '2025-03-05T18:01:00Z,forecast,2,60,22,normal,cancelled', '2025-03-05T19:01:00+01:00,forecast,2,60,22,normal,cancelled', '2025-03-05T18:01:00Z,forecast,2,60,23,normal,cancelled'].join('\n'));
    expect(t.rows).toHaveLength(2);
    expect(t.duplicates).toEqual([expect.objectContaining({ line: 3, duplicateOfLine: 2 })]);
  });

  it('rejects invalid rows with a reason instead of crashing', () => {
    const t = parseTrace(
      [HEADER, '2025-03-04T10:00:00Z,nlp,3,60,55,normal,succeeded', '2025-03-06T11:00:00Z,nlp,16,120,100,normal,succeeded', 'not-a-date,nlp,1,1,1,low,failed', '2025-03-06T11:00:00Z,nlp,1,0,1,low,failed', '2025-03-06T11:00:00Z,nlp,1,5,1,urgent,failed', '2025-03-06T11:00:00Z,nlp,1,5,1'].join('\n'),
    );
    expect(t.rows).toHaveLength(0);
    expect(t.invalid.map((i) => i.line)).toEqual([2, 3, 4, 5, 6, 7]);
    expect(t.invalid[0].reason).toMatch(/gpus=3/);
  });

  it('handles the real trace', () => {
    const t = parseTrace(TRACE);
    expect(t.invalid.map((i) => i.line)).toEqual([88, 393]); // gpus=3 and gpus=16
    expect(t.duplicates.length).toBe(14);
    expect(t.offsetTimestamps).toBe(15);
    expect(t.rows.length).toBe(494 - 2 - 14);
    for (let i = 1; i < t.rows.length; i++) expect(t.rows[i].submittedAt).toBeGreaterThanOrEqual(t.rows[i - 1].submittedAt);
  });
});

describe('percentile', () => {
  it('uses nearest rank', () => {
    const xs = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(xs, 50)).toBe(50);
    expect(percentile(xs, 90)).toBe(90);
    expect(percentile(xs, 99)).toBe(99);
    expect(percentile([], 50)).toBe(0);
  });
});

describe('trace replay', () => {
  it('replays the whole trace: every job ends and costs balance exactly', () => {
    const trace = parseTrace(TRACE);
    const r = runReplay(trace, 'shared', { isolationMode: 'shared' });
    expect(r.overall.jobs).toBe(trace.rows.length);
    expect(r.attribution_drift_units).toBe(0);
    expect(r.total_cost).toBeGreaterThan(0);
    expect(r.teams.map((t) => t.team)).toEqual(['forecast', 'nlp', 'platform', 'speech', 'vision']);
    for (const t of r.teams) {
      expect(t.p50_wait_min).toBeGreaterThanOrEqual(0);
      expect(t.p50_wait_min).toBeLessThanOrEqual(t.p90_wait_min);
      expect(t.p90_wait_min).toBeLessThanOrEqual(t.p99_wait_min);
    }
  });

  it('derives key findings from the data and never preempts normal/high work', () => {
    const s = compareFromCsv(TRACE);
    const f = s.findings;
    expect(f.cold_start.boot_minutes).toEqual([4, 8]);
    expect(f.cold_start.p50_range[0]).toBeGreaterThanOrEqual(0);
    expect(f.burst).toMatchObject({ team: 'vision', jobs: 158, fleet_gpu_cap: 80 });
    expect(f.burst!.gpus_requested).toBeGreaterThan(f.burst!.fleet_gpu_cap);
    expect(f.interruptible!.low_priority_gpu_hour_share_pct).toBe(22.2);
    expect(f.interruptible!.compute_savings_pct).toBeGreaterThan(0);
    for (const r of s.results) {
      expect(r.requeued_by_priority.normal).toBe(0);
      expect(r.requeued_by_priority.high).toBe(0);
      for (const t of r.teams) {
        expect(t.gpu_hours).toBeCloseTo(t.completed_gpu_hours + t.preempted_gpu_hours, 3);
      }
    }
    const spot = s.results.find((r) => r.policy === 'isolated+interruptible')!;
    expect(spot.requeued_jobs).toBe(spot.requeued_by_priority.low);
    expect(spot.teams.reduce((n, t) => n + t.requeued_jobs, 0)).toBe(spot.requeued_jobs);
  });

  it('is deterministic and compares policies', () => {
    const csv = TRACE.split('\n').slice(0, 120).join('\n');
    const a = compareFromCsv(csv);
    const b = compareFromCsv(csv);
    expect(a.results.map((r) => r.total_cost)).toEqual(b.results.map((r) => r.total_cost));
    expect(a.results.map((r) => r.policy)).toEqual(['shared', 'isolated', 'isolated+interruptible']);
    for (const r of a.results) expect(r.attribution_drift_units).toBe(0);
  });
});
