import { DEFAULT_CONFIG, type BrokerConfig } from './config.js';
import { AllocationRepo } from './db/allocationRepo.js';
import { inTransaction, openDatabase, type Db } from './db/database.js';
import { EventRepo } from './db/eventRepo.js';
import { JobRepo } from './db/jobRepo.js';
import { MetaRepo } from './db/metaRepo.js';
import { NodeRepo } from './db/nodeRepo.js';
import { buildCostReport, type CostReport } from './billing/costReport.js';
import { providerBill } from './billing/providerBill.js';
import type { BrokerNode, GpuCount, Job, JobStatus, Outcome, Priority } from './domain/types.js';
import { RECLAIMED, TERMINAL_STATUSES } from './domain/types.js';
import { FakeCloudProvider } from './provider/fakeCloudProvider.js';
import type { NodeType } from './provider/catalog.js';
import { Scheduler, type SchedulerContext } from './scheduler/scheduler.js';
import { SimClock } from './sim/clock.js';

export interface SubmitInput {
  team: string;
  gpus: GpuCount;
  estimatedMinutes: number;
  priority: Priority;
  idempotencyKey: string;
  actualMinutes?: number | null;
  outcome?: Outcome | null;
}

export interface BrokerOptions {
  dbPath?: string;
  /** Simulated time used only the very first time a database is created. */
  startAtMs?: number;
  config?: Partial<BrokerConfig>;
}

const MINUTE = 60_000;
export const DEFAULT_SIM_START = Date.parse('2025-03-10T00:00:00Z');

/**
 * The Job Broker. It owns the simulated clock, the fake provider and the scheduler,
 * and keeps all state in SQLite. Every public mutation runs in one transaction, so a
 * crash leaves either the old state or the new one, never half of each.
 */
export class Broker implements SchedulerContext {
  readonly db: Db;
  readonly clock: SimClock;
  readonly provider: FakeCloudProvider;
  private readonly jobs: JobRepo;
  private readonly nodes: NodeRepo;
  private readonly allocations: AllocationRepo;
  private readonly meta: MetaRepo;
  private readonly scheduler: Scheduler;
  private cfg: BrokerConfig;

  constructor(opts: BrokerOptions = {}) {
    this.db = openDatabase(opts.dbPath ?? ':memory:');
    this.meta = new MetaRepo(this.db);
    this.jobs = new JobRepo(this.db);
    this.nodes = new NodeRepo(this.db);
    this.allocations = new AllocationRepo(this.db);

    // Config is persisted on first start; later starts reuse it unless overridden.
    const saved = this.meta.get('config');
    this.cfg = { ...DEFAULT_CONFIG, ...(saved ? JSON.parse(saved) : {}), ...(opts.config ?? {}) };
    this.meta.set('config', JSON.stringify(this.cfg));

    this.clock = new SimClock(new EventRepo(this.db), this.meta, opts.startAtMs ?? DEFAULT_SIM_START);
    this.provider = new FakeCloudProvider(this.db, this.clock, {
      seed: this.cfg.seed,
      outagesEnabled: this.cfg.outagesEnabled,
    });
    this.scheduler = new Scheduler(this);

    this.provider.setListener({
      onNodeReady: (id) => this.handleNodeReady(id),
      onNodeFailed: (id) => this.handleNodeEnded(id, 'failed'),
      onReclaimNotice: (id) => this.handleReclaimNotice(id),
      onNodeReclaimed: (id) => this.handleNodeEnded(id, 'terminated', RECLAIMED),
    });
    this.clock.on('job.end', (e) => this.handleJobEnd(e.ref));
    this.clock.on('node.reap', (e) => this.handleReap(e.ref));
    this.clock.on('scheduler.retry', () => {});
    this.clock.setAfterEach(() => this.scheduler.runPass());
  }

  close(): void {
    this.db.close();
  }

  // ---------------------------------------------------------------- public API

  now(): number {
    return this.clock.now();
  }

  config(): BrokerConfig {
    return this.cfg;
  }

  updateConfig(patch: Partial<BrokerConfig>): BrokerConfig {
    return this.tx(() => {
      this.cfg = { ...this.cfg, ...patch };
      this.meta.set('config', JSON.stringify(this.cfg));
      this.scheduler.runPass();
      return this.cfg;
    });
  }

  /** Submit a job. Returns `created: false` (and the original job) for a repeated key. */
  submit(input: SubmitInput): { job: Job; created: boolean } {
    return this.tx(() => {
      const existing = this.jobs.findByKey(input.idempotencyKey);
      if (existing) return { job: existing, created: false };
      const job: Job = {
        id: `job-${String(this.meta.nextSeq('job_seq')).padStart(6, '0')}`,
        idempotencyKey: input.idempotencyKey,
        team: input.team,
        gpus: input.gpus,
        estimatedMinutes: input.estimatedMinutes,
        actualMinutes: input.actualMinutes ?? null,
        plannedOutcome: input.outcome ?? null,
        priority: input.priority,
        status: 'queued',
        submittedAt: this.now(),
        firstStartedAt: null,
        startedAt: null,
        endsAt: null,
        endedAt: null,
        nodeId: null,
        requeues: 0,
      };
      this.jobs.save(job);
      this.scheduler.runPass();
      return { job: this.jobs.get(job.id)!, created: true };
    });
  }

  getJob(id: string): Job | undefined {
    return this.jobs.get(id);
  }

  listJobs(filter: { status?: JobStatus; team?: string; limit?: number } = {}): Job[] {
    return this.jobs.list(filter);
  }

  allJobs(): Job[] {
    return this.jobs.all();
  }

  jobCounts(): Record<string, number> {
    return this.jobs.countByStatus();
  }

  /** Cancel a queued or running job. A running job frees its GPUs immediately. */
  cancel(id: string): Job | undefined {
    return this.tx(() => {
      const job = this.jobs.get(id);
      if (!job || TERMINAL_STATUSES.includes(job.status)) return job;
      this.finishJob(job, 'cancelled', 'cancelled');
      this.scheduler.runPass();
      return this.jobs.get(id);
    });
  }

  /** Report completion of a running job (the alternative to simulated completion). */
  complete(id: string, outcome: Outcome): Job | undefined {
    return this.tx(() => {
      const job = this.jobs.get(id);
      if (!job || job.status !== 'running') return job;
      this.finishJob(job, outcome, outcome);
      this.scheduler.runPass();
      return this.jobs.get(id);
    });
  }

  listNodes(includeEnded = false): BrokerNode[] {
    return includeEnded ? this.nodes.all() : this.nodes.alive();
  }

  nodeUsage(): Map<string, number> {
    return this.allocations.usedGpusByNode();
  }

  advanceBy(ms: number): void {
    this.tx(() => this.clock.advanceBy(ms));
  }

  advanceTo(ms: number): void {
    this.tx(() => this.clock.advanceTo(ms));
  }

  /** Fire every pending event (all jobs finish, idle nodes are reaped). */
  drain(limitMs?: number): void {
    this.tx(() => this.clock.runUntilIdle(limitMs));
  }

  costReport(start = 0, end = this.now()): CostReport {
    return buildCostReport(this.provider.listNodes(), this.allocations.overlapping(start, end), start, end, this.now());
  }

  providerBillUnits(start = 0, end = this.now()): number {
    return providerBill(this.provider.listNodes(), start, end, this.now()).reduce((s, l) => s + l.costUnits, 0);
  }

  backoffState(): { until: number; failures: number } {
    return { until: this.meta.getNumber('backoff_until', 0), failures: this.meta.getNumber('backoff_failures', 0) };
  }

  /** Re-run the scheduler (e.g. after a restart, to resume placing queued jobs). */
  resume(): void {
    this.tx(() => this.scheduler.runPass());
  }

  // ------------------------------------------------------- SchedulerContext

  queuedJobs(): Job[] {
    return this.jobs.byStatus('queued');
  }

  aliveNodes(): BrokerNode[] {
    return this.nodes.alive();
  }

  openAllocations(): { nodeId: string; team: string; gpus: number }[] {
    return this.allocations.openAll();
  }

  startJob(job: Job, nodeId: string): void {
    const now = this.now();
    const node = this.nodes.get(nodeId)!;
    // Scheduling used the estimate only; the simulator ends the job at actual_minutes.
    const runMinutes = job.actualMinutes ?? job.estimatedMinutes;
    job.status = 'running';
    job.nodeId = nodeId;
    job.startedAt = now;
    job.firstStartedAt ??= now;
    job.endsAt = now + Math.round(runMinutes * MINUTE);
    this.jobs.save(job);
    this.allocations.open(job.id, nodeId, job.team, job.gpus, now);
    node.idleSince = null;
    node.ownerTeam = job.team;
    this.nodes.save(node);
    this.clock.schedule(job.endsAt, 'job.end', `${job.id}@${now}`);
  }

  launchNode(type: NodeType, interruptible: boolean, ownerTeam: string): BrokerNode {
    const p = this.provider.launchNode(type.name, { interruptible });
    const node: BrokerNode = {
      id: p.id,
      type: p.type,
      gpus: p.gpus,
      interruptible: p.interruptible,
      status: 'booting',
      launchedAt: p.launchedAt,
      readyAt: null,
      endedAt: null,
      ownerTeam,
      idleSince: null,
    };
    this.nodes.save(node);
    return node;
  }

  terminateNode(nodeId: string, reason: string): void {
    const node = this.nodes.get(nodeId);
    if (!node) return;
    for (const a of this.allocations.openOnNode(nodeId)) {
      this.requeue(this.jobs.get(a.jobId)!, reason);
    }
    this.provider.terminateNode(nodeId);
    node.status = 'terminated';
    node.endedAt = this.now();
    node.idleSince = null;
    this.nodes.save(node);
  }

  launchesBlocked(): boolean {
    return this.now() < this.meta.getNumber('backoff_until', 0);
  }

  /** Exponential backoff: no launches until the retry event; existing nodes keep working. */
  onCapacityUnavailable(): void {
    const failures = this.meta.getNumber('backoff_failures', 0) + 1;
    const delaySec = Math.min(this.cfg.backoffBaseSeconds * 2 ** (failures - 1), this.cfg.backoffMaxSeconds);
    const until = this.now() + delaySec * 1000;
    this.meta.set('backoff_failures', failures);
    this.meta.set('backoff_until', until);
    this.meta.nextSeq('capacity_errors');
    this.clock.schedule(until, 'scheduler.retry', 'backoff');
  }

  onLaunchSucceeded(): void {
    this.meta.set('backoff_failures', 0);
  }

  capacityErrors(): number {
    return this.meta.getNumber('capacity_errors', 0);
  }

  // ------------------------------------------------------------ event handlers

  private handleNodeReady(id: string): void {
    const node = this.nodes.get(id);
    if (!node || node.status !== 'booting') return;
    node.status = 'ready';
    node.readyAt = this.now();
    this.nodes.save(node);
    this.markIdleIfEmpty(node);
  }

  private handleReclaimNotice(id: string): void {
    const node = this.nodes.get(id);
    if (!node || (node.status !== 'ready' && node.status !== 'booting')) return;
    node.status = 'draining'; // no new placements; running jobs keep going until reclaim
    this.nodes.save(node);
  }

  /** Boot failure or reclaim: the node is gone; its jobs go back to the queue. */
  private handleNodeEnded(id: string, status: 'failed' | 'terminated', reason = 'boot failed'): void {
    const node = this.nodes.get(id);
    if (!node || node.status === 'terminated' || node.status === 'failed') return;
    for (const a of this.allocations.openOnNode(id)) this.requeue(this.jobs.get(a.jobId)!, reason);
    node.status = status;
    node.endedAt = this.now();
    node.idleSince = null;
    this.nodes.save(node);
  }

  private handleJobEnd(ref: string): void {
    const [jobId, startedAt] = ref.split('@');
    const job = this.jobs.get(jobId);
    if (!job || job.status !== 'running' || job.startedAt !== Number(startedAt)) return; // stale
    this.finishJob(job, job.plannedOutcome ?? 'succeeded', 'completed');
  }

  private handleReap(nodeId: string): void {
    const node = this.nodes.get(nodeId);
    if (!node || node.status !== 'ready' || node.idleSince === null) return;
    if (this.allocations.openOnNode(nodeId).length > 0) return;
    if (this.now() < this.reapAt(node)) return; // node was busy again since; a newer event exists
    this.terminateNode(nodeId, 'idle reaper');
  }

  // ------------------------------------------------------------------ helpers

  private finishJob(job: Job, status: Outcome, reason: string): void {
    const now = this.now();
    const nodeId = job.nodeId;
    if (job.status === 'running') this.allocations.close(job.id, now, reason);
    job.status = status;
    job.endedAt = now;
    job.endsAt = null;
    job.nodeId = null;
    this.jobs.save(job);
    if (nodeId) {
      const node = this.nodes.get(nodeId);
      if (node?.status === 'draining' && this.allocations.openOnNode(nodeId).length === 0) {
        this.terminateNode(nodeId, 'drained before reclaim');
      } else if (node) {
        this.markIdleIfEmpty(node);
      }
    }
  }

  private requeue(job: Job, reason: string): void {
    this.allocations.close(job.id, this.now(), reason);
    job.status = 'queued';
    job.nodeId = null;
    job.startedAt = null;
    job.endsAt = null;
    job.requeues += 1;
    this.jobs.save(job);
  }

  private markIdleIfEmpty(node: BrokerNode): void {
    if (node.status !== 'ready' || this.allocations.openOnNode(node.id).length > 0) return;
    node.idleSince = this.now();
    this.nodes.save(node);
    this.clock.schedule(this.reapAt(node), 'node.reap', node.id);
  }

  /** Idle for N minutes, and never before the 10-minute minimum charge is used up. */
  private reapAt(node: BrokerNode): number {
    return Math.max(node.idleSince! + this.cfg.idleTimeoutMinutes * MINUTE, node.launchedAt + 10 * MINUTE);
  }

  private tx<T>(fn: () => T): T {
    return inTransaction(this.db, fn);
  }
}
