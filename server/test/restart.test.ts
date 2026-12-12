import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MIN, T0, job, makeBroker } from './helpers.js';

describe('restart safety', () => {
  const dirs: string[] = [];
  const tempDb = () => {
    const dir = mkdtempSync(join(tmpdir(), 'broker-'));
    dirs.push(dir);
    return join(dir, 'broker.db');
  };
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

  it('resumes the clock, jobs, nodes and billing after a restart', () => {
    const path = tempDb();
    const first = makeBroker({}, path);
    const running = first.submit(job({ team: 'a', gpus: 4, actualMinutes: 60, idempotencyKey: 'k-run' })).job;
    first.advanceBy(10 * MIN);
    const queued = first.submit(job({ team: 'b', gpus: 8, actualMinutes: 30, idempotencyKey: 'k-queued' })).job;
    const stoppedAt = first.now();
    const billBefore = first.providerBillUnits();
    const nodesBefore = first.listNodes().map((n) => n.id);
    first.close(); // "crash"

    const second = makeBroker({}, path);
    second.resume();
    expect(second.now()).toBe(stoppedAt); // not reset to 0, not wall-clock
    expect(second.now()).toBeGreaterThan(T0);
    expect(second.listNodes().map((n) => n.id)).toEqual(nodesBefore);
    expect(second.getJob(running.id)!.status).toBe('running');
    expect(second.getJob(queued.id)!.status).toBe('queued');

    // Same key after restart is still deduplicated.
    expect(second.submit(job({ idempotencyKey: 'k-run' })).created).toBe(false);

    // Alive nodes keep billing.
    second.advanceBy(5 * MIN);
    expect(second.providerBillUnits()).toBeGreaterThan(billBefore);

    // Pending events (job ends, boots) still fire.
    second.drain();
    expect(second.getJob(running.id)!.status).toBe('succeeded');
    expect(second.getJob(queued.id)!.status).toBe('succeeded');
    expect(second.listNodes()).toHaveLength(0);
    const report = second.costReport();
    expect(report.teams.reduce((s, t) => s + t.total_cost_units, 0)).toBe(second.providerBillUnits());
    second.close();
  });

  it('gives identical results with or without a restart in the middle', () => {
    const scenario = (restart: boolean) => {
      const path = tempDb();
      let b = makeBroker({ outagesEnabled: true, seed: 11 }, path);
      for (let i = 0; i < 30; i++) {
        b.submit(job({ team: `t${i % 3}`, gpus: ([1, 2, 4, 8] as const)[i % 4], actualMinutes: 20 + i * 7, idempotencyKey: `s-${i}` }));
        b.advanceBy(4 * MIN);
        if (restart && i === 15) {
          b.close();
          b = makeBroker({ outagesEnabled: true, seed: 11 }, path);
          b.resume();
        }
      }
      b.drain();
      const out = { bill: b.providerBillUnits(), ends: b.allJobs().map((j) => j.endedAt) };
      b.close();
      return out;
    };
    expect(scenario(true)).toEqual(scenario(false));
  });
});
