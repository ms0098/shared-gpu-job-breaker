import type { IsolationMode } from './domain/types.js';

/** All tunables in one place. Every field can be overridden per broker instance. */
export interface BrokerConfig {
  /** Seed for every random stream (boot times, boot failures, outages, reclaims). */
  seed: number;
  /** Idle reaper: terminate a ready node after this many minutes with no running jobs. */
  idleTimeoutMinutes: number;
  isolationMode: IsolationMode;
  /** Run low-priority jobs on interruptible nodes (35% price, may be reclaimed). */
  allowInterruptible: boolean;
  /** Aging: a job gains one priority level per this many minutes of waiting. */
  agingMinutesPerLevel: number;
  /** Fairness: soft per-team share of the current fleet's GPUs while the queue is deep. */
  teamSoftCapShare: number;
  /** Fairness cap only applies when more than this many jobs are queued. */
  teamCapQueueDepth: number;
  /** Node slots an over-cap team may never launch into (kept free for other teams). */
  fairnessReservedNodes: number;
  /** Backoff after CapacityUnavailable: base and max, in seconds. */
  backoffBaseSeconds: number;
  backoffMaxSeconds: number;
  /** Fake provider: simulate bursty CapacityUnavailable windows. */
  outagesEnabled: boolean;
}

export const DEFAULT_CONFIG: BrokerConfig = {
  seed: 42,
  idleTimeoutMinutes: 10,
  isolationMode: 'shared',
  allowInterruptible: false,
  agingMinutesPerLevel: 60,
  teamSoftCapShare: 0.5,
  teamCapQueueDepth: 5,
  fairnessReservedNodes: 2,
  backoffBaseSeconds: 60,
  backoffMaxSeconds: 15 * 60,
  outagesEnabled: true,
};

/** Read overrides from environment variables (used by the HTTP server entry point). */
export function configFromEnv(env: NodeJS.ProcessEnv = process.env): Partial<BrokerConfig> {
  const out: Partial<BrokerConfig> = {};
  if (env.SEED) out.seed = Number(env.SEED);
  if (env.IDLE_TIMEOUT_MINUTES) out.idleTimeoutMinutes = Number(env.IDLE_TIMEOUT_MINUTES);
  if (env.ISOLATION_MODE === 'shared' || env.ISOLATION_MODE === 'isolated') {
    out.isolationMode = env.ISOLATION_MODE;
  }
  if (env.ALLOW_INTERRUPTIBLE) out.allowInterruptible = env.ALLOW_INTERRUPTIBLE === 'true';
  if (env.OUTAGES_ENABLED) out.outagesEnabled = env.OUTAGES_ENABLED !== 'false';
  return out;
}
