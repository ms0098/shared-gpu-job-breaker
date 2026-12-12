import { describe, expect, it } from 'vitest';
import { MIN, T0, advanceUntil, job, makeBroker, stepMinutes } from './helpers.js';

describe('Broker scheduling', () => {
  it('launches a node, starts the job once ready, and ends it at actual_minutes (not the estimate)', () => {
    const b = makeBroker();
    const { job: j } = b.submit(job({ estimatedMinutes: 30, actualMinutes: 90, outcome: 'succeeded' }));
    expect(b.getJob(j.id)!.status).toBe('queued');
    expect(b.listNodes()).toHaveLength(1);
    expect(b.listNodes()[0].type).toBe('gpu-s');

    b.advanceBy(9 * MIN);
    const started = b.getJob(j.id)!;
    expect(started.status).toBe('running');
    const runStart = started.firstStartedAt!;
    expect(runStart - T0).toBeGreaterThanOrEqual(4 * MIN);

    b.advanceTo(runStart + 60 * MIN); // well past the 30-minute estimate
    expect(b.getJob(j.id)!.status).toBe('running');
    b.advanceTo(runStart + 90 * MIN);
    expect(b.getJob(j.id)!.status).toBe('succeeded');
    expect(b.getJob(j.id)!.endedAt).toBe(runStart + 90 * MIN);
  });

  it('ends failed and cancelled trace jobs at actual_minutes with that outcome', () => {
    const b = makeBroker();
    const f = b.submit(job({ actualMinutes: 3, outcome: 'failed' })).job;
    const c = b.submit(job({ actualMinutes: 20, outcome: 'cancelled' })).job;
    b.drain();
    expect(b.getJob(f.id)!.status).toBe('failed');
    expect(b.getJob(c.id)!.status).toBe('cancelled');
    expect(b.getJob(c.id)!.endedAt! - b.getJob(c.id)!.firstStartedAt!).toBe(20 * MIN);
  });

  it('reuses a ready node with free GPUs instead of launching another', () => {
    const b = makeBroker();
    b.submit(job({ gpus: 2, actualMinutes: 120 }));
    b.advanceBy(10 * MIN);
    expect(b.listNodes().map((n) => n.type)).toEqual(['gpu-m']);
    const second = b.submit(job({ gpus: 2, actualMinutes: 60, team: 'nlp' })).job;
    expect(b.getJob(second.id)!.status).toBe('running');
    expect(b.listNodes()).toHaveLength(1);
  });

  it('isolated mode keeps teams on separate nodes; shared mode packs them', () => {
    for (const [mode, expectedNodes] of [['shared', 1], ['isolated', 2]] as const) {
      const b = makeBroker({ isolationMode: mode });
      b.submit(job({ team: 'a', gpus: 2, actualMinutes: 60 }));
      b.submit(job({ team: 'b', gpus: 2, actualMinutes: 60 }));
      b.advanceBy(9 * MIN);
      expect(b.listNodes()).toHaveLength(expectedNodes);
      for (const n of b.listNodes()) {
        const teams = new Set(b.allJobs().filter((j) => j.nodeId === n.id).map((j) => j.team));
        if (mode === 'isolated') expect(teams.size).toBeLessThanOrEqual(1);
      }
    }
  });

  it('cancels queued and running jobs; a running cancel frees GPUs at once', () => {
    const b = makeBroker();
    const queued = b.submit(job()).job;
    expect(b.cancel(queued.id)!.status).toBe('cancelled');

    const running = b.submit(job({ gpus: 4, actualMinutes: 600 })).job;
    advanceUntil(b, () => b.getJob(running.id)!.status === 'running');
    const nodeId = b.getJob(running.id)!.nodeId!;
    expect(b.nodeUsage().get(nodeId)).toBe(4);
    expect(b.cancel(running.id)!.status).toBe('cancelled');
    expect(b.nodeUsage().get(nodeId) ?? 0).toBe(0);
    expect(b.getJob(running.id)!.endedAt).toBe(b.now());
  });

  it('reaps a node after N idle minutes, not before', () => {
    const b = makeBroker({ idleTimeoutMinutes: 15 });
    const j = b.submit(job({ actualMinutes: 30 })).job;
    b.advanceBy(10 * MIN);
    const end = b.getJob(j.id)!.endsAt!;
    b.advanceTo(end + 14 * MIN);
    expect(b.listNodes()).toHaveLength(1);
    expect(b.listNodes()[0].idleSince).toBe(end);
    b.advanceTo(end + 15 * MIN);
    expect(b.listNodes()).toHaveLength(0);
  });

  it('never has more than 10 nodes alive', () => {
    const b = makeBroker();
    for (let i = 0; i < 25; i++) b.submit(job({ gpus: 8, team: `t${i % 3}`, actualMinutes: 45 }));
    let maxAlive = 0;
    stepMinutes(b, 240, () => {
      maxAlive = Math.max(maxAlive, b.listNodes().length);
      expect(b.provider.aliveCount()).toBeLessThanOrEqual(10);
    });
    expect(maxAlive).toBe(10);
    b.drain();
    expect(b.allJobs().every((j) => j.status === 'succeeded')).toBe(true);
  });

  it('backs off on CapacityUnavailable without tight-looping, then recovers', () => {
    const b = makeBroker();
    b.provider.forceOutage(b.now(), b.now() + 30 * MIN);
    const j = b.submit(job({ actualMinutes: 10 })).job;
    stepMinutes(b, 30);
    expect(b.getJob(j.id)!.status).toBe('queued');
    // 1 + 2 + 4 + 8 + 15 minute backoffs: a handful of attempts, not one per event.
    expect(b.capacityErrors()).toBeGreaterThan(0);
    expect(b.capacityErrors()).toBeLessThanOrEqual(5);
    b.drain();
    expect(b.getJob(j.id)!.status).toBe('succeeded');
  });

  it('keeps placing jobs on existing nodes during an outage', () => {
    const b = makeBroker();
    b.submit(job({ gpus: 4, team: 'a', actualMinutes: 300 }));
    b.advanceBy(10 * MIN);
    b.provider.forceOutage(b.now(), b.now() + 60 * MIN);
    const small = b.submit(job({ gpus: 2, team: 'b', actualMinutes: 300, priority: 'high' })).job;
    const big = b.submit(job({ gpus: 8, team: 'b', actualMinutes: 30 })).job;
    expect(b.getJob(small.id)!.status).toBe('queued'); // the gpu-m is full
    expect(b.getJob(big.id)!.status).toBe('queued');
    expect(b.capacityErrors()).toBeGreaterThan(0);
  });

  it('soft per-team cap: a burst from one team does not starve another', () => {
    const b = makeBroker();
    for (let i = 0; i < 120; i++) b.submit(job({ team: 'burst', gpus: 1, actualMinutes: 120 }));
    b.advanceBy(10 * MIN);
    // The burst may not take the last 2 node slots while its share is over the cap.
    expect(b.listNodes().length).toBeLessThanOrEqual(8);
    const other = b.submit(job({ team: 'quiet', gpus: 1, actualMinutes: 10 })).job;
    const submittedAt = b.now();
    // Within one boot (or one failed boot plus a relaunch), long before the burst drains.
    advanceUntil(b, () => b.getJob(other.id)!.status !== 'queued', 25);
    expect(b.now() - submittedAt).toBeLessThanOrEqual(25 * MIN);
    expect(b.allJobs().filter((j) => j.team === 'burst' && j.status === 'queued').length).toBeGreaterThan(0);
    const burstRunning = b.allJobs().filter((j) => j.team === 'burst' && j.status === 'running');
    expect(burstRunning.length).toBeGreaterThanOrEqual(30);
    b.drain();
    expect(b.allJobs().every((j) => j.status === 'succeeded')).toBe(true);
  });

  it('requeues jobs from a reclaimed interruptible node and finishes them on-demand', () => {
    const b = makeBroker({ allowInterruptible: true, seed: 5 });
    const long = b.submit(job({ priority: 'low', gpus: 1, actualMinutes: 60 * 200 })).job;
    expect(b.listNodes()[0].interruptible).toBe(true);
    b.drain();
    const done = b.getJob(long.id)!;
    expect(done.requeues).toBeGreaterThanOrEqual(1);
    expect(done.status).toBe('succeeded');
    const nodes = b.listNodes(true);
    expect(nodes.some((n) => n.interruptible)).toBe(true);
    expect(nodes.some((n) => !n.interruptible)).toBe(true);
  });

  it('returns the existing job for a repeated idempotency key', () => {
    const b = makeBroker();
    const input = job({ idempotencyKey: 'same' });
    const first = b.submit(input);
    const second = b.submit({ ...input, gpus: 8 });
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.job.id).toBe(first.job.id);
    expect(b.allJobs()).toHaveLength(1);
  });

  it('re-launches for jobs whose node failed to boot', () => {
    // Find a seed whose first launch fails, then check the job still runs.
    for (let seed = 1; seed < 500; seed++) {
      const b = makeBroker({ seed });
      const j = b.submit(job({ actualMinutes: 5 })).job;
      b.advanceBy(16 * MIN);
      if (b.listNodes(true)[0].status !== 'failed') continue;
      b.drain();
      expect(b.getJob(j.id)!.status).toBe('succeeded');
      expect(b.listNodes(true).length).toBeGreaterThanOrEqual(2);
      return;
    }
    throw new Error('no seed with a failed first boot found');
  });
});
