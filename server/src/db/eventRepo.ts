import type { Db } from './database.js';

export interface SimEvent {
  seq: number;
  at: number;
  kind: string;
  ref: string;
}

/** Persistent event queue backing the simulated clock, ordered by (at, seq). */
export class EventRepo {
  constructor(private readonly db: Db) {}

  insert(at: number, kind: string, ref: string): number {
    const r = this.db.prepare('INSERT INTO events (at, kind, ref) VALUES (?, ?, ?)').run(at, kind, ref);
    return Number(r.lastInsertRowid);
  }

  peek(): SimEvent | undefined {
    return this.db.prepare('SELECT seq, at, kind, ref FROM events ORDER BY at, seq LIMIT 1').get() as
      | SimEvent
      | undefined;
  }

  delete(seq: number): void {
    this.db.prepare('DELETE FROM events WHERE seq = ?').run(seq);
  }

  count(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number }).n;
  }

  all(): SimEvent[] {
    return this.db.prepare('SELECT seq, at, kind, ref FROM events ORDER BY at, seq').all() as SimEvent[];
  }
}
