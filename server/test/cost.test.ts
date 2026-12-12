import { describe, expect, it } from 'vitest';
import { UNATTRIBUTED, buildCostReport } from '../src/billing/costReport.js';
import { UNITS_PER_DOLLAR, apportion } from '../src/billing/money.js';
import type { ProviderNode } from '../src/db/providerRepo.js';
import type { Allocation } from '../src/domain/types.js';
import { MIN, job, makeBroker } from './helpers.js';

const H = 60 * MIN;

function node(id: string, over: Partial<ProviderNode> = {}): ProviderNode {
  return {
    id,
    type: 'gpu-m',
    gpus: 4,
    interruptible: false,
    rateMicroPerHour: 4_500_000,
    status: 'terminated',
    launchedAt: 0,
    readyAt: 5 * MIN,
    failedAt: null,
    reclaimAt: null,
    terminatedAt: 2 * H,
    ...over,
  };
}

let allocId = 0;
function alloc(nodeId: string, team: string, gpus: number, start: number, end: number | null, endReason: string | null = null, jobId?: string): Allocation {
  return { id: ++allocId, jobId: jobId ?? `${team}-${allocId}`, nodeId, team, gpus, startedAt: start, endedAt: end, endReason };
}

describe('apportion', () => {
  it('splits integers exactly by weight', () => {
    expect(apportion(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(apportion(10, [3, 1])).toEqual([8, 2]);
    expect(apportion(7, [0, 0])).toEqual([7, 0]);
    const parts = apportion(999_999_999_937, [123_456_789, 987_654_321, 5]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(999_999_999_937);
  });
});

describe('buildCostReport', () => {
  it('charges compute by GPU share and splits node idle time by usage', () => {
    // gpu-m for 2h = $9.00. Team a: 2 GPUs x 1h; team b: 1 GPU x 1h.
    const n = node('n1');
    const r = buildCostReport([n], [alloc('n1', 'a', 2, 10 * MIN, 70 * MIN), alloc('n1', 'b', 1, 10 * MIN, 70 * MIN)], 0, 3 * H, 3 * H);
    const a = r.teams.find((t) => t.team === 'a')!;
    const b = r.teams.find((t) => t.team === 'b')!;
    expect(r.bill.total_cost).toBe(9);
    expect(a.compute_cost).toBe(2.25);
    expect(b.compute_cost).toBe(1.13); // 1.125 rounded; totals still add up
    expect(a.gpu_hours).toBe(2);
    expect(b.gpu_hours).toBe(1);
    // Idle $5.625 split 2:1.
    expect(a.total_cost + b.total_cost).toBeCloseTo(9, 10);
    expect(a.total_cost).toBe(6);
    expect(b.total_cost).toBe(3);
    expect(a.total_cost_units + b.total_cost_units).toBe(r.bill.total_cost_units);
  });

  it('applies the 10-minute minimum and shares orphan nodes across active teams', () => {
    const used = node('used', { terminatedAt: H });
    const failed = node('failed', { type: 'gpu-l', gpus: 8, rateMicroPerHour: 8_500_000, readyAt: null, failedAt: 15 * MIN, terminatedAt: 15 * MIN });
    const brief = node('brief', { type: 'gpu-s', gpus: 1, rateMicroPerHour: 1_000_000, terminatedAt: 2 * MIN });
    const r = buildCostReport(
      [used, failed, brief],
      [alloc('used', 'a', 4, 0, 30 * MIN), alloc('used', 'b', 4, 30 * MIN, H)],
      0,
      2 * H,
      2 * H,
    );
    const expectedUnits = 4_500_000 * 3600 + 8_500_000 * 900 + 1_000_000 * 600;
    expect(r.bill.total_cost_units).toBe(expectedUnits);
    expect(r.teams.reduce((s, t) => s + t.total_cost_units, 0)).toBe(expectedUnits);
    expect(r.teams.find((t) => t.team === 'a')!.total_cost_units).toBe(expectedUnits / 2);
  });

  it('splits GPU-hours into completed and preempted, and counts requeued jobs', () => {
    const spot = node('spot', { interruptible: true, rateMicroPerHour: 1_575_000, status: 'reclaimed', terminatedAt: H });
    const onDemand = node('od', { launchedAt: H, terminatedAt: 4 * H });
    const r = buildCostReport(
      [spot, onDemand],
      [
        alloc('spot', 'a', 2, 10 * MIN, H, 'reclaimed', 'job-1'), // lost attempt: 2 GPUs x 50 min
        alloc('od', 'a', 2, H + 10 * MIN, 3 * H, 'completed', 'job-1'), // retry: 2 GPUs x 110 min
        alloc('od', 'b', 1, H + 10 * MIN, 2 * H, 'completed'),
      ],
      0,
      5 * H,
      5 * H,
    );
    const a = r.teams.find((t) => t.team === 'a')!;
    const b = r.teams.find((t) => t.team === 'b')!;
    expect(a.preempted_gpu_hours).toBeCloseTo(100 / 60, 3);
    expect(a.completed_gpu_hours).toBeCloseTo(220 / 60, 3);
    expect(a.gpu_hours).toBe(round4(a.completed_gpu_hours + a.preempted_gpu_hours));
    expect(a.requeued_jobs).toBe(1);
    expect(a.job_count).toBe(1);
    expect(b).toMatchObject({ requeued_jobs: 0, preempted_gpu_hours: 0 });
    expect(r.bill.requeued_jobs).toBe(1);
    // Preempted work is still paid for: totals still equal the bill exactly.
    expect(r.teams.reduce((s, t) => s + t.total_cost_units, 0)).toBe(r.bill.total_cost_units);
  });

  it('reports cost nobody can be charged for as unattributed', () => {
    const r = buildCostReport([node('lonely', { terminatedAt: H })], [], 0, H, H);
    expect(r.teams).toHaveLength(1);
    expect(r.teams[0].team).toBe(UNATTRIBUTED);
    expect(r.teams[0].total_cost).toBe(4.5);
    expect(r.bill.idle_cost_percent).toBe(100);
  });

  it('clips everything to the requested window', () => {
    const n = node('n1', { terminatedAt: 4 * H });
    const r = buildCostReport([n], [alloc('n1', 'a', 4, 0, 4 * H)], H, 2 * H, 5 * H);
    expect(r.bill.total_cost).toBe(4.5);
    expect(r.teams[0].gpu_hours).toBe(4);
    expect(r.teams[0].attributed_idle_cost).toBe(0);
  });
});

describe('broker cost attribution', () => {
  it('team totals equal the provider bill exactly, to the cost unit', () => {
    const b = makeBroker();
    const teams = ['a', 'b', 'c'];
    for (let i = 0; i < 40; i++) {
      b.submit(job({ team: teams[i % 3], gpus: ([1, 2, 4, 8] as const)[i % 4], actualMinutes: 7 + ((i * 37) % 180) }));
      b.advanceBy(3 * MIN + i * 1000);
    }
    b.drain();
    const report = b.costReport();
    const bill = b.providerBillUnits();
    expect(report.teams.reduce((s, t) => s + t.total_cost_units, 0)).toBe(bill);
    const cents = report.teams.reduce((s, t) => s + Math.round(t.total_cost * 100), 0);
    expect(cents).toBe(Math.round(report.bill.total_cost * 100));
    expect(bill / UNITS_PER_DOLLAR).toBeCloseTo(report.bill.total_cost, 2);
  });

  it('a mid-run window report still balances', () => {
    const b = makeBroker();
    b.submit(job({ team: 'a', gpus: 4, actualMinutes: 300 }));
    b.submit(job({ team: 'b', gpus: 2, actualMinutes: 30 }));
    b.advanceBy(2 * H);
    const start = b.now() - 90 * MIN;
    const report = b.costReport(start, b.now());
    expect(report.teams.reduce((s, t) => s + t.total_cost_units, 0)).toBe(b.providerBillUnits(start, b.now()));
  });
});

function round4(x: number): number {
  return Math.round(x * 1e4) / 1e4;
}
