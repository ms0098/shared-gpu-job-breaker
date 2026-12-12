import { Broker, type SubmitInput } from '../src/broker.js';
import type { BrokerConfig } from '../src/config.js';

export const T0 = Date.parse('2025-03-10T00:00:00Z');
export const MIN = 60_000;

/** A broker with outages off, so tests only see the failures they ask for. */
export function makeBroker(config: Partial<BrokerConfig> = {}, dbPath = ':memory:'): Broker {
  return new Broker({ dbPath, startAtMs: T0, config: { outagesEnabled: false, ...config } });
}

let keySeq = 0;
export function job(overrides: Partial<SubmitInput> = {}): SubmitInput {
  return {
    team: 'vision',
    gpus: 1,
    estimatedMinutes: 30,
    priority: 'normal',
    idempotencyKey: `test-key-${++keySeq}`,
    ...overrides,
  };
}

/** Advance in 1-minute steps, calling check after each (for invariants like the node cap). */
export function stepMinutes(broker: Broker, minutes: number, check?: () => void): void {
  for (let i = 0; i < minutes; i++) {
    broker.advanceBy(MIN);
    check?.();
  }
}

/** Advance minute by minute until pred() holds (fails after maxMinutes). */
export function advanceUntil(broker: Broker, pred: () => boolean, maxMinutes = 120): void {
  for (let i = 0; i < maxMinutes && !pred(); i++) broker.advanceBy(MIN);
  if (!pred()) throw new Error(`condition not met within ${maxMinutes} simulated minutes`);
}
