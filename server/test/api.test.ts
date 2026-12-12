import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { createApp } from '../src/api/app.js';
import { makeBroker } from './helpers.js';

function makeApp() {
  const broker = makeBroker();
  return { broker, app: createApp(broker, { tracePath: resolve(import.meta.dirname, '../../01a_trace.csv') }) };
}

const body = (over: Record<string, unknown> = {}) => ({
  team: 'nlp',
  gpus: 2,
  estimated_minutes: 30,
  priority: 'high',
  idempotency_key: 'api-key-1',
  ...over,
});

describe('HTTP API', () => {
  it('creates a job (201) and returns the same job for a repeated key (200)', async () => {
    const { app } = makeApp();
    const first = await request(app).post('/api/jobs').send(body());
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ team: 'nlp', gpus: 2, status: 'queued', priority: 'high' });
    const again = await request(app).post('/api/jobs').send(body({ gpus: 8 }));
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    expect(again.body.gpus).toBe(2);
    const list = await request(app).get('/api/jobs');
    expect(list.body.jobs).toHaveLength(1);
  });

  it.each([3, 16, 0, 1.5, '2'])('rejects gpus=%s with 400', async (gpus) => {
    const { app } = makeApp();
    const res = await request(app).post('/api/jobs').send(body({ gpus }));
    expect(res.status).toBe(400);
    expect(res.body.details.join(' ')).toMatch(/gpus/);
  });

  it('rejects other invalid input', async () => {
    const { app } = makeApp();
    expect((await request(app).post('/api/jobs').send(body({ idempotency_key: undefined }))).status).toBe(400);
    expect((await request(app).post('/api/jobs').send(body({ estimated_minutes: 0 }))).status).toBe(400);
    expect((await request(app).post('/api/jobs').send(body({ priority: 'urgent' }))).status).toBe(400);
    expect((await request(app).post('/api/jobs').set('content-type', 'application/json').send('{bad')).status).toBe(400);
  });

  it('gets, cancels and reports 404/409 correctly', async () => {
    const { app } = makeApp();
    const id = (await request(app).post('/api/jobs').send(body())).body.id;
    expect((await request(app).get(`/api/jobs/${id}`)).body.id).toBe(id);
    expect((await request(app).get('/api/jobs/nope')).status).toBe(404);
    const cancelled = await request(app).post(`/api/jobs/${id}/cancel`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('cancelled');
    expect((await request(app).post(`/api/jobs/${id}/cancel`)).status).toBe(409);
  });

  it('advances the clock, lists nodes and reports cost', async () => {
    const { app } = makeApp();
    const id = (await request(app).post('/api/jobs').send(body({ actual_minutes: 45 }))).body.id;
    expect((await request(app).get('/api/nodes')).body.nodes).toHaveLength(1);
    const state = await request(app).post('/api/clock/advance').send({ minutes: 30 });
    expect(state.status).toBe(200);
    expect(state.body.sim_time).toBe('2025-03-10T00:30:00.000Z');
    expect((await request(app).get(`/api/jobs/${id}`)).body.status).toBe('running');
    await request(app).post('/api/clock/advance').send({ until_idle: true });
    expect((await request(app).get(`/api/jobs/${id}`)).body.status).toBe('succeeded');

    const cost = await request(app).get('/api/cost').query({ start: '2025-03-10T00:00:00Z', end: '2025-03-10T06:00:00Z' });
    expect(cost.status).toBe(200);
    expect(cost.body.teams[0]).toMatchObject({
      team: 'nlp',
      job_count: 1,
      gpu_hours: 1.5,
      completed_gpu_hours: 1.5,
      preempted_gpu_hours: 0,
      requeued_jobs: 0,
    });
    expect(cost.body.teams[0].total_cost).toBe(cost.body.bill.total_cost);
    expect((await request(app).get('/api/cost').query({ start: 'yesterday' })).status).toBe(400);
  });

  it('completes a running job via the API', async () => {
    const { app } = makeApp();
    const id = (await request(app).post('/api/jobs').send(body({ actual_minutes: 500 }))).body.id;
    await request(app).post('/api/clock/advance').send({ minutes: 30 });
    const done = await request(app).post(`/api/jobs/${id}/complete`).send({ outcome: 'failed' });
    expect(done.status).toBe(200);
    expect(done.body.status).toBe('failed');
  });

  it('switches isolation mode and forces an outage', async () => {
    const { app } = makeApp();
    const cfg = await request(app).patch('/api/config').send({ isolation_mode: 'isolated', idle_timeout_minutes: 5 });
    expect(cfg.body).toMatchObject({ isolation_mode: 'isolated', idle_timeout_minutes: 5 });
    const out = await request(app).post('/api/provider/outage').send({ minutes: 20 });
    expect(out.body.provider_in_outage).toBe(true);
    await request(app).post('/api/jobs').send(body());
    expect((await request(app).get('/api/state')).body.capacity_errors).toBe(1);
  });

  it('runs a replay without touching live state', async () => {
    const { app, broker } = makeApp();
    const csv = 'submitted_at,team,gpus,estimated_minutes,actual_minutes,priority,outcome\n2025-03-03T01:57:00Z,vision,1,15,8,normal,succeeded\n2025-03-03T02:00:00Z,vision,3,15,8,normal,succeeded';
    const res = await request(app).post('/api/replay').send({ csv });
    expect(res.status).toBe(200);
    expect(res.body.trace).toMatchObject({ valid_rows: 1, invalid_rejected: 1 });
    expect(res.body.results).toHaveLength(3);
    expect(broker.allJobs()).toHaveLength(0);
  });
});
