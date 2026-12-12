import express, { type ErrorRequestHandler } from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Broker } from '../broker.js';
import { costRouter } from './routes/cost.js';
import { jobsRouter } from './routes/jobs.js';
import { nodesRouter } from './routes/nodes.js';
import { replayRouter } from './routes/replay.js';
import { systemRouter } from './routes/system.js';

export interface AppOptions {
  tracePath: string;
  /** Built Angular app to serve at /, if present. */
  staticDir?: string;
}

export function createApp(broker: Broker, opts: AppOptions): express.Express {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.use('/api/jobs', jobsRouter(broker));
  app.use('/api/nodes', nodesRouter(broker));
  app.use('/api/cost', costRouter(broker));
  app.use('/api/replay', replayRouter(opts.tracePath));
  app.use('/api', systemRouter(broker));
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'not found' }));

  if (opts.staticDir && existsSync(opts.staticDir)) {
    const dir = opts.staticDir;
    app.use(express.static(dir));
    app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(join(dir, 'index.html')));
  }

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'body is not valid JSON' });
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  };
  app.use(onError);
  return app;
}
