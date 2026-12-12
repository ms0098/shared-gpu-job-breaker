import { Router } from 'express';
import type { Broker } from '../../broker.js';

/** GET /api/cost?start=ISO&end=ISO (defaults: the whole history up to now). */
export function costRouter(broker: Broker): Router {
  const r = Router();
  r.get('/', (req, res) => {
    const start = parseTime(req.query.start, 0);
    const end = parseTime(req.query.end, broker.now());
    if (start === null || end === null) return res.status(400).json({ error: 'start/end must be ISO-8601 timestamps' });
    if (end <= start) return res.status(400).json({ error: 'end must be after start' });
    res.json(broker.costReport(start, end));
  });
  return r;
}

function parseTime(v: unknown, fallback: number): number | null {
  if (v === undefined || v === '') return fallback;
  const ms = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isNaN(ms) ? null : ms;
}
