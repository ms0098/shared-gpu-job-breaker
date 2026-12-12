# Shared GPU Job Broker

A service that accepts GPU jobs from teams, places them on rented cloud nodes, starts and stops nodes to control cost, and reports cost per team. Everything runs on a **simulated clock** against a **deterministic fake cloud**, so a week of traffic replays in about 2 seconds.

- **Backend:** Node.js + TypeScript + Express, `better-sqlite3` for restart-safe state
- **Frontend:** Angular 22 (standalone components, signals), polling every 2 s
- **Tests:** Vitest, 63 tests, a few seconds

> The brief prefers Python. This submission uses TypeScript end to end, as requested for this build, so the backend and the Angular client share one language.

---

## Quick start

Requires Node.js ≥ 20 (developed on Node 24).

```bash
npm install        # installs server/ and client/ with their lock files (npm ci)
npm start          # builds both, then serves UI + API on http://localhost:3000
```

```bash
npm test           # the whole test suite
npm run replay     # replays 01a_trace.csv under 3 policies; writes docs/replay-report.md
```

Development with live reload: `npm run dev:server` (API on :3000) and `npm run dev:client` (UI on :4200, proxying `/api`).

| env var | default | meaning |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `DB_PATH` | `data/broker.db` | SQLite file (delete it to start a fresh simulation) |
| `IDLE_TIMEOUT_MINUTES` | `10` | idle reaper timeout |
| `ISOLATION_MODE` | `shared` | `shared` or `isolated` |
| `ALLOW_INTERRUPTIBLE` | `false` | low-priority jobs on interruptible nodes |
| `OUTAGES_ENABLED` | `true` | random bursty `CapacityUnavailable` windows |
| `SEED` | `42` | seed for every random stream |

Config is saved in the database on first start; later starts reuse it unless overridden by these variables (or `PATCH /api/config`).

---

## Repository layout

```
server/src
  sim/            clock.ts (event-driven SimClock), rng.ts (seeded PRNG with persistable state)
  provider/       fakeCloudProvider.ts, catalog.ts (prices), limits.ts (provider facts), errors.ts
  scheduler/      scheduler.ts (one pass), placement.ts (best-fit, node sizing), queueOrder.ts (priority + aging)
  billing/        providerBill.ts (the invoice), costReport.ts (attribution), money.ts (integer money)
  db/             schema.ts + one small repository per table
  replay/         traceParser.ts (cleaning), replayRunner.ts, compare.ts, policies.ts, format.ts, cli.ts
  api/            app.ts, routes/*.ts, validation.ts (zod), serializers.ts
  broker.ts       ties clock + provider + scheduler + SQLite together; one transaction per operation
  index.ts        HTTP entry point
server/test       one file per area (clock, provider, placement, scheduler, cost, restart, replay, api)
client/src/app    core/ (API client, models, polling store) and components/ (one file per panel)
docs/replay-report.md   output of `npm run replay`
```

---

## Architecture

```
 HTTP (Express) ──► Broker ──► Scheduler.runPass()      (after every event and API call)
                      │  │
                      │  └──► FakeCloudProvider ── launch_node / terminate_node
                      │            │  schedules provider.ready / boot_failed / reclaim events
                      ▼            ▼
                    SimClock (event queue in SQLite, ordered by (time, insertion seq))
                      │
                    SQLite: meta (clock, counters, config, backoff), events, jobs, nodes,
                            allocations, provider_nodes, provider_state (rng + outage calendar)
```

**Simulated clock.** Time only moves when `advanceTo(t)` is called (by the API, the UI buttons or the replay). Events fire in exact `(time, seq)` order, and every handler is followed by a scheduling pass. Nothing sleeps. Handlers check state before acting, so a stale event (for example the end of a job that was already cancelled) is a no-op. The queue lives in SQLite, so a restart resumes with the same pending events.

**Fake provider.** It is its own module with its own tables, so its invoice is an independent source of truth.
- Boot takes 240–480 s (seeded). 3% of launches never get ready and report failure at 900 s.
- At most 10 nodes alive. An 11th launch raises `NodeLimitExceededError`.
- Bursty outages: windows of 10–45 min, separated by exponential gaps (mean 8 h), generated lazily from a seeded stream. A launch inside a window raises `CapacityUnavailableError`. `POST /api/provider/outage` forces one.
- Billing is per second from `launch_node`, through boot, idle and failed boots, with a 600 s minimum per node.
- Interruptible nodes cost 35% of the on-demand price. Reclaim time is exponential with a mean of 20 h (a hazard of about 5% per node-hour), with a notice 2 minutes earlier.

**Persistence.** Every public broker operation (submit, cancel, complete, advance, config change) runs in **one SQLite transaction** (WAL mode). A crash leaves the old state or the new one, never a mix.

---

## API

All bodies and responses are JSON. Timestamps are ISO-8601 UTC.

| method & path | purpose |
|---|---|
| `POST /api/jobs` | submit `{team, gpus, estimated_minutes, priority, idempotency_key, actual_minutes?, outcome?}`. **201** if created; **200** with the original job if the key was seen before; **400** for invalid input (e.g. `gpus` 3 or 16) |
| `GET /api/jobs?status=&team=&limit=` | list jobs (newest first) and counts per status |
| `GET /api/jobs/:id` | one job (404 if unknown) |
| `POST /api/jobs/:id/cancel` | cancel a queued or running job (409 if already finished); a running job frees its GPUs immediately |
| `POST /api/jobs/:id/complete` | `{outcome}`: report completion of a running job (the alternative to simulated completion) |
| `GET /api/nodes?all=true` | alive nodes (or all, with `all=true`) with used GPUs, idle minutes and owner team |
| `GET /api/cost?start=&end=` | per-team cost report for a window (default: all history up to now): `job_count`, `gpu_hours`, `completed_gpu_hours`, `preempted_gpu_hours`, `requeued_jobs`, `compute_cost`, `attributed_idle_cost`, `total_cost` |
| `GET /api/state` | simulated time, next event, job counts, outage/backoff status, config |
| `POST /api/clock/advance` | `{minutes}` or `{until_idle: true}` |
| `GET/PATCH /api/config` | `{isolation_mode, idle_timeout_minutes, allow_interruptible}` |
| `POST /api/provider/outage` | `{minutes}`: force `CapacityUnavailable` for a while (demo/testing) |
| `POST /api/replay` | `{csv?, seed?}`: replay the bundled trace (or posted CSV) under every policy in separate in-memory brokers; the live state is not touched |

```bash
curl -s localhost:3000/api/jobs -H 'content-type: application/json' \
  -d '{"team":"nlp","gpus":4,"estimated_minutes":60,"priority":"high","idempotency_key":"nlp-run-17"}'
curl -s localhost:3000/api/clock/advance -H 'content-type: application/json' -d '{"minutes":30}'
curl -s 'localhost:3000/api/cost?start=2025-03-10T00:00:00Z&end=2025-03-11T00:00:00Z'
```

`actual_minutes` and `outcome` are **simulation inputs only**. The scheduler never reads them. A job ends exactly at `actual_minutes` (or at the estimate if not given) with that outcome, and is never killed for overrunning its estimate.

---

## Design decisions

### Scheduling (one pass, run after every event and API call)
1. **Order** the queue by `priority level (low 0, normal 1, high 2) + minutes waited / 60`, ties FIFO. Aging means a low job that has waited 2+ hours outranks a fresh high job: nothing starves.
2. **Place** each job on the **best-fit ready node** (fewest GPUs left over; ties go to a node already used by the same team, then the smaller node).
3. Otherwise **reserve it on a booting node** with room. Reservations are virtual and recomputed every pass, so a backlog does not launch one node per pass.
4. Otherwise **launch**. Node size follows the whole compatible backlog, not just this job: 1 GPU → gpu-s, 2–4 → gpu-m, ≥5 → gpu-l. When a burst arrives one job at a time, capacity grows gpu-s → gpu-m → gpu-l instead of one small node per submission. With a hard cap of 10 nodes, packing is what keeps a burst moving, and per GPU a gpu-l ($1.06/h) is cheaper than a gpu-m ($1.125/h).
5. **At the node cap**, an empty ready node that cannot fit the job is given back to free a slot. Its 10-minute minimum is already paid, so this costs nothing extra.

**What `high` means:** ordering only (plus aging). **No preemption.** Killing a running job wastes all its work, and these jobs have no checkpoints. High priority goes to the front of the queue and nothing more.

### Fairness: a soft per-team share, active only when the queue is deep
Fairness is only enforced while more than 5 jobs are waiting. In that state, a team holding ≥ 50% of the current fleet's GPUs (running + reserved) is *over share*:
- its jobs are placed **after** every other team's in the pass;
- it may fill GPUs that are free anyway, so nothing idles because of fairness;
- it may launch new nodes only if no other team is left waiting, and **never into the last 2 node slots**. A team that shows up during someone's burst can always get a node within one boot time.

A team alone in the system loses at most 2 of 10 node slots. That is the price of the other teams' "start within 10 minutes". All knobs are in `config.ts`.

### Security vs. cost: `isolation_mode`
- `shared` (default): teams are bin-packed on the same node. Cheapest.
- `isolated`: **never two teams on one node at the same time**. An empty node can be reused by another team once the first team's jobs have finished; a booting node stays with the team it was launched for.

Isolation is a **switch, not a hard-coded choice**. In the replay it costs about 6–9% more and makes p90 waits clearly worse (see below). The trade-off belongs to Security and Finance, so the broker makes it one config change and shows the price.

### Interruptible routing rule
**Only `low`-priority jobs are eligible for interruptible nodes** (35% price, reclaimable with 2 minutes' notice), and only when `allow_interruptible` is on. `normal` and `high` jobs always run on on-demand nodes, so they are **never preempted**. Engineers who said "my job should start within 10 minutes" are protected from losing work to a reclaim. The rule also appears in the replay report and as a badge on the UI's Cost and Replay panels.

### Provider failures (the Platform team "cannot be paged every week")
- `CapacityUnavailable` → **exponential backoff** (1, 2, 4, 8, 15 min cap) driven by a scheduled clock event. No tight loop: a 30-minute outage costs about 5 launch attempts (tested). During backoff, jobs still go onto existing nodes.
- Failed boot → the node is marked failed. Its reserved jobs are simply re-placed on the next pass.
- Node limit → treated like backpressure, not an error.
- Interruptible reclaim → the node drains (no new jobs) at the 2-minute notice. At reclaim, its jobs are **requeued at the front by age** and restart from scratch (no checkpointing). A reclaimed job **runs on-demand from then on**: the first replay without this rule kept re-launching a 46-hour platform job on spot and doubled that team's bill.

### Idle reaper
A ready node with no running jobs is terminated after `IDLE_TIMEOUT_MINUTES` (default 10), and never before 10 minutes after launch, because that time is already paid for. The timeout lets the next job reuse a warm node instead of paying another 4–8 minute boot. The sensitivity is below.

### Cost attribution
Money is held in exact integer units (micro-dollars-per-hour × seconds; every price divides evenly by its GPU count), so there is no floating-point drift.
- **Compute cost** of a job: its share of the node (`gpus / node gpus × node price`) for the seconds it ran inside the window.
- **Idle cost** of a node (boot time, idle time, unused GPUs, minimum-charge padding) goes to **the teams that ran on that node in the window, in proportion to their compute there**: whoever caused the node to exist pays for its waste. This answers Finance's "who is accountable?", and it rewards teams whose jobs pack well.
- Nodes **nobody** ran on in the window (failed boots, nodes idling out) are spread over all active teams by compute. If no team was active, the cost is reported as `(unattributed)`.
- Splits use largest-remainder apportionment, first in cost units, then again when rounding to cents. **Σ team totals == provider invoice exactly**, both in units and in displayed cents. The replay checks this (`drift` column, always 0) and the CLI exits non-zero if it isn't.
- `gpu_hours` = requested GPUs × hours run in the window, split into `completed_gpu_hours` (runs not cut short by a reclaim, including runs that ended `failed`/`cancelled` and runs still in progress) and `preempted_gpu_hours` (attempts lost when an interruptible node was reclaimed, then redone). `completed + preempted == gpu_hours` exactly.
- `requeued_jobs` = jobs with at least one run cut short by a reclaim in the window. `job_count` = jobs that ran in the window.
- Preempted attempts were really paid for, so they stay in the team's compute cost. The bill reconciliation (`drift = 0`) is unchanged.

### Restart safety
The clock (`sim_clock_ms`), event queue, jobs, nodes, allocations, provider nodes, RNG states and outage calendar are all in SQLite. On start, the broker reloads everything, **resumes at the saved simulated time** (never 0, never wall-clock), keeps alive nodes billing, and runs a scheduling pass. A test runs the same scenario with and without a restart in the middle and gets **bit-identical** results.

---

## Trace data: anomalies found and how they are handled

| anomaly in `01a_trace.csv` | handling |
|---|---|
| 15 timestamps with `+01:00` / `-07:00` offsets | parsed as ISO-8601 with zone → UTC. Anything without an explicit zone is rejected rather than guessed |
| 22 rows out of chronological order | stable sort by UTC time (ties keep file order) |
| 14 exact duplicate rows (13 identical lines, plus line 352, which is line 351 written as `19:01+01:00` instead of `18:01Z`) | deterministic idempotency key = hash of the row normalised to UTC; a repeat is skipped and logged, the way a retried client submission would be |
| `gpus=3` (line 88) and `gpus=16` (line 393) | rejected with a reason, replay continues. A real client would get a 400 |
| a ~160-job burst of 1-GPU, 30-min vision jobs within 5 minutes on 3/5 06:10 | kept. This is exactly the case the fairness rule is for |
| extreme overruns (est. 60 → 2880 min; est. 240 → 2783 min) | kept. The scheduler only knows estimates; jobs end at `actual_minutes` |
| `failed` / `cancelled` rows | run until their `actual_minutes` with that outcome. Their wait time and cost count |

Duplicates within the vision burst are identical to the second. They could be two genuine jobs, but with no job name in the data, "exact duplicate = retry" is the safer reading. It is documented and easy to flip.

---

## Replay results (`npm run replay`, seed 42; full report in [docs/replay-report.md](docs/replay-report.md))

478 valid jobs over 7 days. Wait = first start − submission, in minutes.

| policy | total cost | idle % | p50 / p90 / p99 wait | started ≤ 10 min | nodes launched |
|---|---|---|---|---|---|
| **shared** (default) | **$3,199.14** | 30.1% | **4.2 / 73.8 / 94.3** | **69.5%** | 106 |
| isolated | $3,423.36 | 34.2% | 5.7 / 121.7 / 153.1 | 63.4% | 160 |
| isolated + interruptible (`low` only) | $2,918.08 | 29.4% | 6.7 / 113.6 / 146.2 | 60.0% | 209 |

Per team (shared): p50 / p90 / p99 wait, total cost.

| team | jobs | p50 | p90 | p99 | started ≤ 10 min | total cost |
|---|---|---|---|---|---|---|
| forecast | 63 | 0 | 4 | 7.3 | 100% | $329.26 |
| nlp | 80 | 0 | 7.2 | 19.5 | 96.3% | $596.04 |
| platform | 24 | 0 | 1 | 4.7 | 100% | $365.65 |
| speech | 56 | 4.7 | 7.6 | 22.7 | 92.9% | $1,211.03 |
| vision | 255 | 24.6 | 85.2 | 97.1 | 45.5% | $697.16 |

### Key Findings & Trade-Offs
These are computed from the replay on every run (see `server/src/replay/findings.ts`), so they stay true if the trace, seed or scheduler changes.
- **Cold-start floor.** Overall p50 waits are **4.2–6.7 min** (4.2 shared, 5.7 isolated, 6.7 isolated+interruptible). They sit at the provider's **4–8 minute boot window**: a job that cannot reuse a warm node waits at least one boot, so the median is bounded by node start-up, not by the scheduler. Teams whose jobs usually find a warm node (forecast, nlp, platform in `shared`) have p50 = 0.
- **2025-03-05 `vision` burst.** **158** 1-GPU jobs (~31 min each; 158 after removing exact duplicates) arrived within 5 minutes from 06:10 UTC. That is about twice the hard cap of 10 nodes (**80 GPUs**), so the burst has to run in at least two waves. `vision` p50 is **24.6 min shared vs 38.8 min isolated** (51.9 min isolated+interruptible). This queueing comes from the provider cap, not from a scheduler defect, and the fairness rule keeps it from spilling onto the other teams.
- **Interruptible trade-off.** Restricting interruptible nodes to `low`-priority jobs (**22.2%** of trace GPU-hours) gives **−8.6% compute cost** (−14.8% total bill) for `isolated+interruptible` vs `isolated`. All **10 requeued jobs were `low` priority: 0 `normal`, 0 `high`**. 65.8 GPU-hours were lost to reclaims and redone.

**Reading the numbers**
- **Every team except vision starts > 90% of jobs within 10 minutes.** Vision's tail is its own 160-job burst: 160 GPUs requested at once against a hard ceiling of 80 GPUs (10 × gpu-l). The fairness rule keeps that burst from spilling onto the other teams, which is its purpose. Speech's p50 of ~5 min is mostly the 4–8 min boot of its 8-GPU nodes.
- **Isolation costs about 7% more on this seed (6–9% across seeds 1–3)** and roughly doubles the vision tail, because isolated teams cannot share partly used nodes. If Security's rule is non-negotiable, the cost is known and moderate. My recommendation: run `isolated` only for teams whose data actually requires it (a per-team flag is listed below as next work).
- **Interruptible nodes for low-priority jobs save about 15% of the bill over isolated on-demand** (8.6% of compute cost; the rest comes from cheaper idle time), at the cost of 10 requeued low-priority jobs (65.8 GPU-hours redone) and slower low-priority starts. Worth enabling for teams that can tolerate a restart.
- **Where the 30% idle cost comes from.** Finance's "a third is idle" reproduces almost exactly. Breakdown for shared (seed 42):

  | source | cost | share of bill |
  |---|---|---|
  | unused GPUs on busy nodes (fragmentation, e.g. a 2-GPU job on a 4-GPU gpu-m, or a long straggler left alone on a gpu-l) | $759 | 23.7% |
  | empty ready nodes waiting for the reaper | $127 | 4.0% |
  | boot time | $68 | 2.1% |
  | failed boots | $9 | 0.3% |

  The reaper is **not** where the money goes. **Fragmentation is.** A 2-GPU job can only run on a 4-GPU node, and a long job holding 1 GPU keeps a whole gpu-l alive.
- **Idle-timeout sensitivity** (shared): 0 min → $3,040 / p90 68; 5 min → $3,167 / p90 68; 10 min → $3,199 / p90 74; 20 min → $3,157 / p90 100. Shorter timeouts save up to ~5% here because the 10-minute minimum already covers short reuse. I kept 10 min as the default because it matches the minimum charge. It is a one-line config change, and the numbers above are the case for lowering it.
- **Tried and rejected:** right-sizing nodes for long-estimate jobs to avoid stranding big nodes. It made cost slightly worse, because estimates in this trace are poor predictors (e.g. 60 → 2880 min).

---

## Assumptions
- Simulated time for a fresh live server starts at 2025-03-10 00:00 UTC. Replays start at the first submission in the trace.
- A job needs one node (no multi-node jobs). A 16-GPU request is therefore impossible and rejected.
- Wait time of a job cancelled while queued = time until cancellation. In the trace every job runs, so this case does not arise there.
- A requeued job (after a reclaim) keeps its original submission time for aging and wait time.
- The idle reaper never terminates a node in its first 10 minutes, because that time is already paid for.
- The cost report covers on-demand and interruptible nodes alike, at the price actually paid.

## What I cut / would build next
1. **Per-team isolation flag** (isolate only the teams whose data requires it) instead of a global mode.
2. **Packing-aware placement for fragmentation**, the biggest idle source: prefer nodes whose remaining jobs end soon, and consolidate stragglers at launch time (a short-lived node for the long job).
3. **Preemption for high priority with checkpointing**, only once jobs can checkpoint.
4. **Auth and team identity** (the team is currently a free-text field), per-team quotas and budgets with alerts to Finance.
5. **SSE/WebSocket push** instead of 2-second polling; pagination for very long job lists.
6. **Observability for the Platform team**: metrics for queue depth, launch failures and backoff state, plus alerts only on sustained failure (e.g. > 30 min in backoff), so nobody gets paged for a normal outage burst.
7. Multi-node jobs, and real provider adapters behind the same interface.

## Tests
`npm test` runs 63 Vitest tests in a few seconds:
- **clock:** chronological order, tie order, cascading events, persistence.
- **provider:** boot window, ~3% failure rate over 3,000 launches, determinism, the 10-node cap, forced and bursty outages, the 10-minute minimum, interruptible pricing.
- **placement & queue order:** best fit, isolation, interruptible eligibility, node sizing, priority, aging.
- **scheduler:** ends at `actual_minutes` (never the estimate), failed/cancelled outcomes, node reuse, cancel frees GPUs, reaper timing, never > 10 nodes, backoff without tight loop, work continues during outages, fairness under a 120-job burst, reclaim + requeue, idempotency, relaunch after a failed boot.
- **billing:** apportionment, compute/idle split, completed vs preempted GPU-hours and requeue counts, minimum charge, orphan nodes, window clipping, **Σ teams == invoice to the unit**.
- **restart:** resume mid-flight; identical results with and without a restart in the middle.
- **replay:** offsets, sorting, duplicates (including the offset-disguised one), invalid rows, the real trace, full replay with zero drift, computed key findings, no `normal`/`high` job ever requeued, determinism.
- **API:** 201/200 idempotency, 400 for gpus 3/16/0/1.5/"2", 404/409, clock, cost window, config, outage, replay.

## AI usage
Built with Claude Code (Anthropic), which wrote the code, tests and this README while I directed the design and requirements. I reviewed the design decisions, and I'll be able to walk through and change any module live.

*Time: I'll fill in start/finish times and hours worked before submitting.*
