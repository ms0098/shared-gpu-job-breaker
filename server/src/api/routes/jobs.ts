import { Router } from 'express';
import type { Broker } from '../../broker.js';
import type { JobStatus } from '../../domain/types.js';
import { jobJson } from '../serializers.js';
import { completeJobSchema, describeIssues, submitJobSchema } from '../validation.js';

export function jobsRouter(broker: Broker): Router {
  const r = Router();

  /** Submit. 201 when created, 200 with the original job when the key was seen before. */
  r.post('/', (req, res) => {
    const parsed = submitJobSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'invalid job', details: describeIssues(parsed.error) });
    const b = parsed.data;
    const { job, created } = broker.submit({
      team: b.team,
      gpus: b.gpus as 1 | 2 | 4 | 8,
      estimatedMinutes: b.estimated_minutes,
      priority: b.priority,
      idempotencyKey: b.idempotency_key,
      actualMinutes: b.actual_minutes,
      outcome: b.outcome,
    });
    res.status(created ? 201 : 200).json(jobJson(job, broker.now()));
  });

  r.get('/', (req, res) => {
    const status = typeof req.query.status === 'string' ? (req.query.status as JobStatus) : undefined;
    const team = typeof req.query.team === 'string' ? req.query.team : undefined;
    const limit = Math.min(Number(req.query.limit ?? 500) || 500, 5000);
    const now = broker.now();
    res.json({ jobs: broker.listJobs({ status, team, limit }).map((j) => jobJson(j, now)), counts: broker.jobCounts() });
  });

  r.get('/:id', (req, res) => {
    const job = broker.getJob(req.params.id);
    if (!job) return res.status(404).json({ error: 'job not found' });
    res.json(jobJson(job, broker.now()));
  });

  r.post('/:id/cancel', (req, res) => {
    const before = broker.getJob(req.params.id);
    if (!before) return res.status(404).json({ error: 'job not found' });
    if (before.status !== 'queued' && before.status !== 'running') {
      return res.status(409).json({ error: `job is already ${before.status}`, job: jobJson(before, broker.now()) });
    }
    res.json(jobJson(broker.cancel(req.params.id)!, broker.now()));
  });

  /** Completion reported by a caller instead of the simulator. */
  r.post('/:id/complete', (req, res) => {
    const parsed = completeJobSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'invalid body', details: describeIssues(parsed.error) });
    const before = broker.getJob(req.params.id);
    if (!before) return res.status(404).json({ error: 'job not found' });
    if (before.status !== 'running') return res.status(409).json({ error: `job is ${before.status}, not running` });
    res.json(jobJson(broker.complete(req.params.id, parsed.data.outcome)!, broker.now()));
  });

  return r;
}
