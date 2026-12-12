import { Router } from 'express';
import type { Broker } from '../../broker.js';
import { nodeJson } from '../serializers.js';

export function nodesRouter(broker: Broker): Router {
  const r = Router();
  r.get('/', (req, res) => {
    const usage = broker.nodeUsage();
    const now = broker.now();
    const nodes = broker.listNodes(req.query.all === 'true');
    res.json({ nodes: nodes.map((n) => nodeJson(n, usage.get(n.id) ?? 0, now)) });
  });
  return r;
}
