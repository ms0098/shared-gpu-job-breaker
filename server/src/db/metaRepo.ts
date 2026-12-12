import type { Db } from './database.js';

/** Key/value store for broker-level scalars (clock, id counters, backoff state). */
export class MetaRepo {
  constructor(private readonly db: Db, private readonly table = 'meta') {}

  get(key: string): string | undefined {
    const row = this.db.prepare(`SELECT value FROM ${this.table} WHERE key = ?`).get(key) as
      | { value: string }
      | undefined;
    return row?.value;
  }

  getNumber(key: string, fallback: number): number {
    const v = this.get(key);
    return v === undefined ? fallback : Number(v);
  }

  set(key: string, value: string | number): void {
    this.db
      .prepare(
        `INSERT INTO ${this.table} (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, String(value));
  }

  /** Atomically increment a counter and return the new value. */
  nextSeq(key: string): number {
    const n = this.getNumber(key, 0) + 1;
    this.set(key, n);
    return n;
  }
}
