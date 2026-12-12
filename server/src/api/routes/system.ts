import { Router } from 'express';
import type { Broker } from '../../broker.js';
import { advanceSchema, configPatchSchema, describeIssues, outageSchema } from '../validation.js';

/** Simulation controls: clock, config, forced outages, and an overview for the UI. */
export function systemRouter(broker: Broker): Router {
  const r = Router();

  r.get('/state', (_req, res) => res.json(stateJson(broker)));

  r.post('/clock/advance', (req, res) => {
    const parsed = advanceSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'invalid body', details: describeIssues(parsed.error) });
    if (parsed.data.until_idle) broker.drain();
    else broker.advanceBy(Math.round(parsed.data.minutes! * 60) * 1000);
    res.json(stateJson(broker));
  });

  r.get('/config', (_req, res) => res.json(configJson(broker)));

  r.patch('/config', (req, res) => {
    const parsed = configPatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'invalid config', details: describeIssues(parsed.error) });
    const p = parsed.data;
    broker.updateConfig({
      ...(p.isolation_mode && { isolationMode: p.isolation_mode }),
      ...(p.idle_timeout_minutes !== undefined && { idleTimeoutMinutes: p.idle_timeout_minutes }),
      ...(p.allow_interruptible !== undefined && { allowInterruptible: p.allow_interruptible }),
    });
    res.json(configJson(broker));
  });

  /** Demo/test hook: make launch_node fail with CapacityUnavailable for N minutes. */
  r.post('/provider/outage', (req, res) => {
    const parsed = outageSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'invalid body', details: describeIssues(parsed.error) });
    const now = broker.now();
    broker.provider.forceOutage(now, now + parsed.data.minutes * 60_000);
    res.json(stateJson(broker));
  });

  return r;
}

function configJson(broker: Broker) {
  const c = broker.config();
  return {
    isolation_mode: c.isolationMode,
    idle_timeout_minutes: c.idleTimeoutMinutes,
    allow_interruptible: c.allowInterruptible,
    aging_minutes_per_level: c.agingMinutesPerLevel,
    team_soft_cap_share: c.teamSoftCapShare,
    seed: c.seed,
  };
}

function stateJson(broker: Broker) {
  const now = broker.now();
  const backoff = broker.backoffState();
  return {
    sim_time: new Date(now).toISOString(),
    sim_clock_ms: now,
    next_event_at: broker.clock.nextEventAt() === undefined ? null : new Date(broker.clock.nextEventAt()!).toISOString(),
    job_counts: broker.jobCounts(),
    alive_nodes: broker.listNodes().length,
    provider_in_outage: broker.provider.inOutage(now),
    launch_backoff_until: backoff.until > now ? new Date(backoff.until).toISOString() : null,
    capacity_errors: broker.capacityErrors(),
    config: configJson(broker),
  };
}
