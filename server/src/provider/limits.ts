/** Hard facts about the fake cloud provider, in simulated seconds. */
export const PROVIDER_LIMITS = {
  maxAliveNodes: 10,
  bootMinSeconds: 4 * 60,
  bootMaxSeconds: 8 * 60,
  bootFailureRate: 0.03,
  bootFailureAfterSeconds: 15 * 60,
  minimumChargeSeconds: 10 * 60,
  reclaimNoticeSeconds: 2 * 60,
  /** ~5% of interruptible node-hours are reclaimed: hazard of 0.05 per hour. */
  meanHoursToReclaim: 20,
  /** Outage bursts: mean gap between windows and window length range. */
  meanHoursBetweenOutages: 8,
  outageMinMinutes: 10,
  outageMaxMinutes: 45,
} as const;
