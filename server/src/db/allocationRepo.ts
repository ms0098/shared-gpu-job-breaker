import type { Db } from './database.js';
import type { Allocation } from '../domain/types.js';

interface AllocationRow {
  id: number;
  job_id: string;
  node_id: string;
  team: string;
  gpus: number;
  started_at: number;
  ended_at: number | null;
  end_reason: string | null;
}

function toAllocation(r: AllocationRow): Allocation {
  return {
    id: r.id,
    jobId: r.job_id,
    nodeId: r.node_id,
    team: r.team,
    gpus: r.gpus,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    endReason: r.end_reason,
  };
}

/** Allocations are the append-only history of which job ran on which node, and when. */
export class AllocationRepo {
  constructor(private readonly db: Db) {}

  open(jobId: string, nodeId: string, team: string, gpus: number, at: number): void {
    this.db
      .prepare('INSERT INTO allocations (job_id, node_id, team, gpus, started_at) VALUES (?, ?, ?, ?, ?)')
      .run(jobId, nodeId, team, gpus, at);
  }

  close(jobId: string, at: number, reason: string): void {
    this.db
      .prepare('UPDATE allocations SET ended_at = ?, end_reason = ? WHERE job_id = ? AND ended_at IS NULL')
      .run(at, reason, jobId);
  }

  /** GPUs in use per alive node (open allocations only). */
  usedGpusByNode(): Map<string, number> {
    const rows = this.db
      .prepare('SELECT node_id, SUM(gpus) AS used FROM allocations WHERE ended_at IS NULL GROUP BY node_id')
      .all() as { node_id: string; used: number }[];
    return new Map(rows.map((r) => [r.node_id, r.used]));
  }

  openAll(): Allocation[] {
    return (
      this.db.prepare('SELECT * FROM allocations WHERE ended_at IS NULL ORDER BY id').all() as AllocationRow[]
    ).map(toAllocation);
  }

  openOnNode(nodeId: string): Allocation[] {
    return (
      this.db
        .prepare('SELECT * FROM allocations WHERE node_id = ? AND ended_at IS NULL ORDER BY id')
        .all(nodeId) as AllocationRow[]
    ).map(toAllocation);
  }

  /** Allocations whose run overlaps [start, end). Open ones overlap up to `now`. */
  overlapping(start: number, end: number): Allocation[] {
    return (
      this.db
        .prepare('SELECT * FROM allocations WHERE started_at < ? AND (ended_at IS NULL OR ended_at > ?) ORDER BY id')
        .all(end, start) as AllocationRow[]
    ).map(toAllocation);
  }

  all(): Allocation[] {
    return (this.db.prepare('SELECT * FROM allocations ORDER BY id').all() as AllocationRow[]).map(toAllocation);
  }
}
