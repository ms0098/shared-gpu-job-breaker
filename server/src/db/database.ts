import Database from 'better-sqlite3';
import { SCHEMA } from './schema.js';

export type Db = Database.Database;

/** Open (or create) the broker database. Use ':memory:' for tests and trace replay. */
export function openDatabase(path: string): Db {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.exec(SCHEMA);
  return db;
}

/**
 * Run fn inside a transaction. better-sqlite3 turns nested calls into savepoints,
 * so broker operations can freely compose without partial writes on error.
 */
export function inTransaction<T>(db: Db, fn: () => T): T {
  return db.transaction(fn)();
}
