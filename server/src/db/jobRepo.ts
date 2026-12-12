import type { Db } from './database.js';
import type { GpuCount, Job, JobStatus, Outcome, Priority } from '../domain/types.js';

interface JobRow {
  id: string;
  idempotency_key: string;
  team: string;
  gpus: number;
  estimated_minutes: number;
  actual_minutes: number | null;
  planned_outcome: string | null;
  priority: string;
  status: string;
  submitted_at: number;
  first_started_at: number | null;
  started_at: number | null;
  ends_at: number | null;
  ended_at: number | null;
  node_id: string | null;
  requeues: number;
}

function toJob(r: JobRow): Job {
  return {
    id: r.id,
    idempotencyKey: r.idempotency_key,
    team: r.team,
    gpus: r.gpus as GpuCount,
    estimatedMinutes: r.estimated_minutes,
    actualMinutes: r.actual_minutes,
    plannedOutcome: r.planned_outcome as Outcome | null,
    priority: r.priority as Priority,
    status: r.status as JobStatus,
    submittedAt: r.submitted_at,
    firstStartedAt: r.first_started_at,
    startedAt: r.started_at,
    endsAt: r.ends_at,
    endedAt: r.ended_at,
    nodeId: r.node_id,
    requeues: r.requeues,
  };
}

export class JobRepo {
  constructor(private readonly db: Db) {}

  save(j: Job): void {
    this.db
      .prepare(
        `INSERT INTO jobs (id, idempotency_key, team, gpus, estimated_minutes, actual_minutes,
           planned_outcome, priority, status, submitted_at, first_started_at, started_at,
           ends_at, ended_at, node_id, requeues)
         VALUES (@id, @idempotencyKey, @team, @gpus, @estimatedMinutes, @actualMinutes,
           @plannedOutcome, @priority, @status, @submittedAt, @firstStartedAt, @startedAt,
           @endsAt, @endedAt, @nodeId, @requeues)
         ON CONFLICT(id) DO UPDATE SET
           status = excluded.status, first_started_at = excluded.first_started_at,
           started_at = excluded.started_at, ends_at = excluded.ends_at,
           ended_at = excluded.ended_at, node_id = excluded.node_id, requeues = excluded.requeues`,
      )
      .run(j);
  }

  get(id: string): Job | undefined {
    const r = this.db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow | undefined;
    return r && toJob(r);
  }

  findByKey(key: string): Job | undefined {
    const r = this.db.prepare('SELECT * FROM jobs WHERE idempotency_key = ?').get(key) as JobRow | undefined;
    return r && toJob(r);
  }

  byStatus(status: JobStatus): Job[] {
    return (
      this.db.prepare('SELECT * FROM jobs WHERE status = ? ORDER BY submitted_at, id').all(status) as JobRow[]
    ).map(toJob);
  }

  list(filter: { status?: JobStatus; team?: string; limit?: number } = {}): Job[] {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (filter.status) {
      where.push('status = ?');
      args.push(filter.status);
    }
    if (filter.team) {
      where.push('team = ?');
      args.push(filter.team);
    }
    const sql = `SELECT * FROM jobs ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                 ORDER BY submitted_at DESC, id DESC LIMIT ?`;
    return (this.db.prepare(sql).all(...args, filter.limit ?? 1000) as JobRow[]).map(toJob);
  }

  all(): Job[] {
    return (this.db.prepare('SELECT * FROM jobs ORDER BY submitted_at, id').all() as JobRow[]).map(toJob);
  }

  countByStatus(): Record<string, number> {
    const rows = this.db.prepare('SELECT status, COUNT(*) AS n FROM jobs GROUP BY status').all() as {
      status: string;
      n: number;
    }[];
    return Object.fromEntries(rows.map((r) => [r.status, r.n]));
  }
}
