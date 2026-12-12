import type { BrokerConfig } from '../config.js';

export interface PolicySpec {
  name: string;
  description: string;
  config: Partial<BrokerConfig>;
}

/** The policies compared in the replay. All use the same seed, so only the policy differs. */
export const REPLAY_POLICIES: PolicySpec[] = [
  {
    name: 'shared',
    description: 'Multi-team bin-packing on shared nodes (default; cheapest)',
    config: { isolationMode: 'shared' },
  },
  {
    name: 'isolated',
    description: 'One team per node at any instant (Security requirement)',
    config: { isolationMode: 'isolated' },
  },
  {
    name: 'isolated+interruptible',
    description: 'Isolated, with low-priority jobs only on interruptible nodes (35% price); normal/high always on-demand',
    config: { isolationMode: 'isolated', allowInterruptible: true },
  },
];
