import { describe, expect, it } from 'vitest';
import type { Job } from '../src/domain/types.js';
import { bestFit, chooseNodeType, type NodeSlot } from '../src/scheduler/placement.js';
import { orderQueue } from '../src/scheduler/queueOrder.js';

const MIN = 60_000;

function mkJob(id: string, over: Partial<Job> = {}): Job {
  return {
    id,
    idempotencyKey: id,
    team: 'a',
    gpus: 1,
    estimatedMinutes: 30,
    actualMinutes: null,
    plannedOutcome: null,
    priority: 'normal',
    status: 'queued',
    submittedAt: 0,
    firstStartedAt: null,
    startedAt: null,
    endsAt: null,
    endedAt: null,
    nodeId: null,
    requeues: 0,
    ...over,
  };
}

function slot(id: string, gpus: number, free: number, teams: string[] = [], status: 'ready' | 'booting' = 'ready'): NodeSlot {
  return { id, gpus, free, status, interruptible: false, ownerTeam: teams[0] ?? null, teams: new Set(teams) };
}

describe('bestFit', () => {
  it('picks the node with the fewest GPUs left over', () => {
    const slots = [slot('big', 8, 8), slot('mid', 4, 3, ['b']), slot('tight', 4, 2, ['b'])];
    expect(bestFit(slots, mkJob('j', { gpus: 2 }), 'shared', false)?.id).toBe('tight');
    expect(bestFit(slots, mkJob('j', { gpus: 4 }), 'shared', false)?.id).toBe('big');
    expect(bestFit(slots, mkJob('j', { gpus: 8 }), 'shared', false)?.id).toBe('big');
  });

  it('returns nothing when no node has room', () => {
    expect(bestFit([slot('m', 4, 3)], mkJob('j', { gpus: 4 }), 'shared', false)).toBeUndefined();
  });

  it('in isolated mode never mixes teams on a node at the same time', () => {
    const slots = [slot('other', 8, 6, ['b']), slot('empty', 4, 4)];
    expect(bestFit(slots, mkJob('j', { team: 'a', gpus: 2 }), 'shared', false)?.id).toBe('empty');
    expect(bestFit([slots[0]], mkJob('j', { team: 'a', gpus: 2 }), 'isolated', false)).toBeUndefined();
    expect(bestFit(slots, mkJob('j', { team: 'a', gpus: 2 }), 'isolated', false)?.id).toBe('empty');
    expect(bestFit([slot('booting-b', 8, 8, [], 'booting')].map((s) => ({ ...s, ownerTeam: 'b' })), mkJob('j'), 'isolated', false)).toBeUndefined();
  });

  it('keeps low-priority jobs on interruptible nodes and others off them', () => {
    const spot = { ...slot('spot', 8, 8), interruptible: true };
    expect(bestFit([spot], mkJob('j', { priority: 'low' }), 'shared', true)?.id).toBe('spot');
    expect(bestFit([spot], mkJob('j', { priority: 'high' }), 'shared', true)).toBeUndefined();
    expect(bestFit([spot], mkJob('j', { priority: 'low', requeues: 1 }), 'shared', true)).toBeUndefined();
  });
});

describe('chooseNodeType', () => {
  it('uses the cheapest fitting node for a lone job', () => {
    expect(chooseNodeType(mkJob('j', { gpus: 1 }), 1).name).toBe('gpu-s');
    expect(chooseNodeType(mkJob('j', { gpus: 2 }), 2).name).toBe('gpu-m');
    expect(chooseNodeType(mkJob('j', { gpus: 4 }), 4).name).toBe('gpu-m');
    expect(chooseNodeType(mkJob('j', { gpus: 8 }), 8).name).toBe('gpu-l');
  });

  it('packs a backlog of small jobs onto a bigger node', () => {
    expect(chooseNodeType(mkJob('j', { gpus: 1 }), 3).name).toBe('gpu-m');
    expect(chooseNodeType(mkJob('j', { gpus: 1 }), 30).name).toBe('gpu-l');
  });
});

describe('orderQueue', () => {
  it('orders by priority, then submission time', () => {
    const jobs = [
      mkJob('low', { priority: 'low', submittedAt: 0 }),
      mkJob('normal-late', { priority: 'normal', submittedAt: 2 * MIN }),
      mkJob('high', { priority: 'high', submittedAt: 3 * MIN }),
      mkJob('normal-early', { priority: 'normal', submittedAt: 1 * MIN }),
    ];
    expect(orderQueue(jobs, 3 * MIN, 60).map((j) => j.id)).toEqual(['high', 'normal-early', 'normal-late', 'low']);
  });

  it('ages waiting jobs so low priority cannot starve', () => {
    const oldLow = mkJob('old-low', { priority: 'low', submittedAt: 0 });
    const freshHigh = mkJob('fresh-high', { priority: 'high', submittedAt: 150 * MIN });
    // After 150 minutes the low job has gained 2.5 levels: it outranks a fresh high job.
    expect(orderQueue([freshHigh, oldLow], 150 * MIN, 60).map((j) => j.id)).toEqual(['old-low', 'fresh-high']);
    expect(orderQueue([freshHigh, oldLow], 60 * MIN, 60).map((j) => j.id)).toEqual(['fresh-high', 'old-low']);
  });
});
