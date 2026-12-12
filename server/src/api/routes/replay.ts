import { Router } from 'express';
import { existsSync } from 'node:fs';
import { compareFromCsv, compareFromFile } from '../../replay/compare.js';

/**
 * POST /api/replay  body: { csv?: string, seed?: number }
 * Replays a trace (the bundled 01a_trace.csv by default) under each policy in
 * separate in-memory brokers. The live broker state is not touched.
 */
export function replayRouter(defaultTracePath: string): Router {
  const r = Router();
  r.post('/', (req, res) => {
    const csv: unknown = req.body?.csv;
    const seed: unknown = req.body?.seed;
    if (csv !== undefined && typeof csv !== 'string') return res.status(400).json({ error: 'csv must be a string' });
    if (seed !== undefined && (typeof seed !== 'number' || !Number.isInteger(seed))) {
      return res.status(400).json({ error: 'seed must be an integer' });
    }
    try {
      if (csv === undefined && !existsSync(defaultTracePath)) {
        return res.status(404).json({ error: `trace file not found at ${defaultTracePath}` });
      }
      const summary = csv ? compareFromCsv(csv, undefined, seed) : compareFromFile(defaultTracePath, undefined, seed);
      res.json(summary);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });
  return r;
}
