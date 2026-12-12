import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { EventRepo } from '../src/db/eventRepo.js';
import { MetaRepo } from '../src/db/metaRepo.js';
import { providerBill } from '../src/billing/providerBill.js';
import { UNITS_PER_DOLLAR } from '../src/billing/money.js';
import { FakeCloudProvider } from '../src/provider/fakeCloudProvider.js';
import { CapacityUnavailableError, NodeLimitExceededError } from '../src/provider/errors.js';
import { SimClock } from '../src/sim/clock.js';

const MIN = 60_000;

function setup(seed = 7, outagesEnabled = false) {
  const db = openDatabase(':memory:');
  const clock = new SimClock(new EventRepo(db), new MetaRepo(db), 0);
  const provider = new FakeCloudProvider(db, clock, { seed, outagesEnabled });
  const ready: string[] = [];
  const failed: string[] = [];
  provider.setListener({
    onNodeReady: (id) => ready.push(id),
    onNodeFailed: (id) => failed.push(id),
    onReclaimNotice: () => {},
    onNodeReclaimed: () => {},
  });
  return { db, clock, provider, ready, failed };
}

describe('FakeCloudProvider', () => {
  it('boots nodes in 4-8 minutes, and about 3% fail after 15 minutes', () => {
    const { clock, provider, failed } = setup();
    const launches = 3000;
    for (let i = 0; i < launches; i++) {
      const node = provider.launchNode('gpu-s');
      clock.advanceBy(16 * MIN);
      const n = provider.getNode(node.id)!;
      if (n.status === 'ready') {
        const boot = n.readyAt! - n.launchedAt;
        expect(boot).toBeGreaterThanOrEqual(4 * MIN);
        expect(boot).toBeLessThanOrEqual(8 * MIN);
      } else {
        expect(n.status).toBe('failed');
        expect(n.failedAt! - n.launchedAt).toBe(15 * MIN);
      }
      provider.terminateNode(node.id);
    }
    const rate = failed.length / launches;
    expect(rate).toBeGreaterThan(0.015);
    expect(rate).toBeLessThan(0.045);
  });

  it('is deterministic for a seed', () => {
    const bootTimes = (seed: number) => {
      const { clock, provider } = setup(seed);
      const ids = Array.from({ length: 8 }, () => provider.launchNode('gpu-m').id);
      clock.advanceBy(20 * MIN);
      return ids.map((id) => provider.getNode(id)!.readyAt ?? 'failed');
    };
    expect(bootTimes(1)).toEqual(bootTimes(1));
    expect(bootTimes(1)).not.toEqual(bootTimes(2));
  });

  it('refuses an 11th alive node', () => {
    const { provider } = setup();
    for (let i = 0; i < 10; i++) provider.launchNode('gpu-l');
    expect(() => provider.launchNode('gpu-s')).toThrow(NodeLimitExceededError);
    provider.terminateNode('node-0001');
    expect(() => provider.launchNode('gpu-s')).not.toThrow();
  });

  it('throws CapacityUnavailable during a forced outage window only', () => {
    const { clock, provider } = setup();
    provider.forceOutage(0, 30 * MIN);
    expect(() => provider.launchNode('gpu-s')).toThrow(CapacityUnavailableError);
    clock.advanceTo(30 * MIN);
    expect(() => provider.launchNode('gpu-s')).not.toThrow();
  });

  it('produces outages in bursts (contiguous windows), not isolated failures', () => {
    const { clock, provider } = setup(3, true);
    const minutes = 7 * 24 * 60;
    const flags: boolean[] = [];
    for (let m = 0; m < minutes; m++) {
      clock.advanceTo(m * MIN);
      flags.push(provider.inOutage(clock.now()));
    }
    const outageMinutes = flags.filter(Boolean).length;
    const windows = flags.filter((f, i) => f && !flags[i - 1]).length;
    expect(windows).toBeGreaterThan(3);
    expect(outageMinutes / windows).toBeGreaterThanOrEqual(10); // each burst lasts >= 10 min
    expect(outageMinutes / minutes).toBeLessThan(0.2);
  });

  it('bills per second from launch with a 10-minute minimum', () => {
    const { clock, provider } = setup();
    const short = provider.launchNode('gpu-l');
    clock.advanceBy(2 * MIN);
    provider.terminateNode(short.id);
    const long = provider.launchNode('gpu-s');
    clock.advanceBy(61 * MIN + 30_000);
    provider.terminateNode(long.id);

    const lines = providerBill(provider.listNodes(), 0, clock.now() + 60 * MIN, clock.now());
    const s = lines.find((l) => l.nodeId === short.id)!;
    const l = lines.find((l) => l.nodeId === long.id)!;
    expect(s.billedSeconds).toBe(600);
    expect(s.costUnits / UNITS_PER_DOLLAR).toBeCloseTo(8.5 / 6, 10);
    expect(l.billedSeconds).toBe(61 * 60 + 30);
  });

  it('charges interruptible nodes 35% of on-demand', () => {
    const { provider } = setup();
    expect(provider.launchNode('gpu-m', { interruptible: true }).rateMicroPerHour).toBe(1_575_000);
    expect(provider.launchNode('gpu-l', { interruptible: true }).rateMicroPerHour).toBe(2_975_000);
  });
});
