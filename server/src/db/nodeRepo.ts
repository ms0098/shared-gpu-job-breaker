import type { Db } from './database.js';
import type { BrokerNode, NodeStatus } from '../domain/types.js';

interface NodeRow {
  id: string;
  type: string;
  gpus: number;
  interruptible: number;
  status: string;
  launched_at: number;
  ready_at: number | null;
  ended_at: number | null;
  owner_team: string | null;
  idle_since: number | null;
}

function toNode(r: NodeRow): BrokerNode {
  return {
    id: r.id,
    type: r.type,
    gpus: r.gpus,
    interruptible: r.interruptible === 1,
    status: r.status as NodeStatus,
    launchedAt: r.launched_at,
    readyAt: r.ready_at,
    endedAt: r.ended_at,
    ownerTeam: r.owner_team,
    idleSince: r.idle_since,
  };
}

export class NodeRepo {
  constructor(private readonly db: Db) {}

  save(n: BrokerNode): void {
    this.db
      .prepare(
        `INSERT INTO nodes (id, type, gpus, interruptible, status, launched_at, ready_at, ended_at,
           owner_team, idle_since)
         VALUES (@id, @type, @gpus, @interruptible, @status, @launchedAt, @readyAt, @endedAt,
           @ownerTeam, @idleSince)
         ON CONFLICT(id) DO UPDATE SET
           status = excluded.status, ready_at = excluded.ready_at, ended_at = excluded.ended_at,
           owner_team = excluded.owner_team, idle_since = excluded.idle_since`,
      )
      .run({ ...n, interruptible: n.interruptible ? 1 : 0 });
  }

  get(id: string): BrokerNode | undefined {
    const r = this.db.prepare('SELECT * FROM nodes WHERE id = ?').get(id) as NodeRow | undefined;
    return r && toNode(r);
  }

  alive(): BrokerNode[] {
    return (
      this.db
        .prepare(`SELECT * FROM nodes WHERE status IN ('booting', 'ready', 'draining') ORDER BY launched_at, id`)
        .all() as NodeRow[]
    ).map(toNode);
  }

  all(): BrokerNode[] {
    return (this.db.prepare('SELECT * FROM nodes ORDER BY launched_at, id').all() as NodeRow[]).map(toNode);
  }
}
