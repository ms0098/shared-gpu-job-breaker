import type { Db } from './database.js';

export type ProviderNodeStatus = 'booting' | 'ready' | 'failed' | 'terminated' | 'reclaimed';

/** The provider's own record of a node: the source of truth for the cloud bill. */
export interface ProviderNode {
  id: string;
  type: string;
  gpus: number;
  interruptible: boolean;
  rateMicroPerHour: number;
  status: ProviderNodeStatus;
  launchedAt: number;
  readyAt: number | null;
  failedAt: number | null;
  reclaimAt: number | null;
  terminatedAt: number | null;
}

interface Row {
  id: string;
  type: string;
  gpus: number;
  interruptible: number;
  rate_micro_per_hour: number;
  status: string;
  launched_at: number;
  ready_at: number | null;
  failed_at: number | null;
  reclaim_at: number | null;
  terminated_at: number | null;
}

function toNode(r: Row): ProviderNode {
  return {
    id: r.id,
    type: r.type,
    gpus: r.gpus,
    interruptible: r.interruptible === 1,
    rateMicroPerHour: r.rate_micro_per_hour,
    status: r.status as ProviderNodeStatus,
    launchedAt: r.launched_at,
    readyAt: r.ready_at,
    failedAt: r.failed_at,
    reclaimAt: r.reclaim_at,
    terminatedAt: r.terminated_at,
  };
}

export class ProviderRepo {
  constructor(private readonly db: Db) {}

  save(n: ProviderNode): void {
    this.db
      .prepare(
        `INSERT INTO provider_nodes (id, type, gpus, interruptible, rate_micro_per_hour, status,
           launched_at, ready_at, failed_at, reclaim_at, terminated_at)
         VALUES (@id, @type, @gpus, @interruptible, @rateMicroPerHour, @status,
           @launchedAt, @readyAt, @failedAt, @reclaimAt, @terminatedAt)
         ON CONFLICT(id) DO UPDATE SET
           status = excluded.status, ready_at = excluded.ready_at, failed_at = excluded.failed_at,
           terminated_at = excluded.terminated_at`,
      )
      .run({ ...n, interruptible: n.interruptible ? 1 : 0 });
  }

  get(id: string): ProviderNode | undefined {
    const r = this.db.prepare('SELECT * FROM provider_nodes WHERE id = ?').get(id) as Row | undefined;
    return r && toNode(r);
  }

  aliveCount(): number {
    return (
      this.db.prepare(`SELECT COUNT(*) AS n FROM provider_nodes WHERE status IN ('booting', 'ready')`).get() as {
        n: number;
      }
    ).n;
  }

  all(): ProviderNode[] {
    return (this.db.prepare('SELECT * FROM provider_nodes ORDER BY launched_at, id').all() as Row[]).map(toNode);
  }
}
