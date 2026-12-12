import { mkdirSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Broker } from './broker.js';
import { configFromEnv } from './config.js';
import { createApp } from './api/app.js';

const here = dirname(fileURLToPath(import.meta.url));
// src/ -> repo root is 2 levels up; dist/src/ (compiled) is 3.
const repoRoot = resolve(here, here.split(sep).includes('dist') ? '../../..' : '../..');
const dbPath = process.env.DB_PATH ?? resolve(repoRoot, 'data/broker.db');
const port = Number(process.env.PORT ?? 3000);

mkdirSync(dirname(dbPath), { recursive: true });
const broker = new Broker({ dbPath, config: configFromEnv() });
// After a restart: the clock resumes from SQLite, nodes keep billing, and any queued
// jobs are placed again straight away.
broker.resume();

const app = createApp(broker, {
  tracePath: resolve(repoRoot, '01a_trace.csv'),
  staticDir: resolve(repoRoot, 'client/dist/client/browser'),
});

const server = app.listen(port, () => {
  console.log(`GPU Job Broker on http://localhost:${port}  (db: ${dbPath}, sim time: ${new Date(broker.now()).toISOString()})`);
});

function shutdown(): void {
  server.close(() => {
    broker.close();
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
