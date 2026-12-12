import type { Job, Priority } from '../domain/types.js';

const PRIORITY_LEVEL: Record<Priority, number> = { low: 0, normal: 1, high: 2 };

/**
 * Effective priority = priority level + aging. A job gains one level per
 * `agingMinutesPerLevel` minutes of waiting, so a low job that has waited two hours
 * (with the default of 60) ranks with a fresh high job: nothing starves forever.
 */
export function effectivePriority(job: Job, now: number, agingMinutesPerLevel: number): number {
  const waitedMinutes = Math.max(0, now - job.submittedAt) / 60_000;
  return PRIORITY_LEVEL[job.priority] + waitedMinutes / agingMinutesPerLevel;
}

/** Highest effective priority first; ties go to the earlier submission (FIFO). */
export function orderQueue(jobs: Job[], now: number, agingMinutesPerLevel: number): Job[] {
  return [...jobs]
    .map((job) => ({ job, score: effectivePriority(job, now, agingMinutesPerLevel) }))
    .sort((a, b) => b.score - a.score || a.job.submittedAt - b.job.submittedAt || a.job.id.localeCompare(b.job.id))
    .map((x) => x.job);
}
