import type { Db } from '../db/database.js';
import { MetaRepo } from '../db/metaRepo.js';
import { ProviderRepo, type ProviderNode } from '../db/providerRepo.js';
import type { SimClock } from '../sim/clock.js';
import { SeededRng, deriveSeed } from '../sim/rng.js';
import { hourlyRate, nodeType } from './catalog.js';
import { CapacityUnavailableError, NodeLimitExceededError } from './errors.js';
import { PROVIDER_LIMITS as L } from './limits.js';

/** Callbacks the provider uses to tell its client (the broker) about node changes. */
export interface ProviderListener {
  onNodeReady(nodeId: string): void;
  onNodeFailed(nodeId: string): void;
  onReclaimNotice(nodeId: string): void;
  onNodeReclaimed(nodeId: string): void;
}

export interface ProviderOptions {
  seed: number;
  outagesEnabled: boolean;
}

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;

/**
 * Deterministic fake cloud. Randomness comes from seeded streams whose state is
 * persisted, so a restarted provider continues the same sequence. All node state lives
 * in its own tables (provider_nodes, provider_state), separate from the broker's view.
 */
export class FakeCloudProvider {
  private readonly nodes: ProviderRepo;
  private readonly state: MetaRepo;
  private listener: ProviderListener | null = null;

  constructor(
    db: Db,
    private readonly clock: SimClock,
    private readonly options: ProviderOptions,
  ) {
    this.nodes = new ProviderRepo(db);
    this.state = new MetaRepo(db, 'provider_state');
    clock.on('provider.ready', (e) => this.finishBoot(e.ref));
    clock.on('provider.boot_failed', (e) => this.failBoot(e.ref));
    clock.on('provider.reclaim_notice', (e) => this.reclaimNotice(e.ref));
    clock.on('provider.reclaimed', (e) => this.reclaim(e.ref));
  }

  setListener(listener: ProviderListener): void {
    this.listener = listener;
  }

  /** launch_node(type): bills from this instant. Throws on outage or node limit. */
  launchNode(typeName: string, opts: { interruptible?: boolean } = {}): ProviderNode {
    const now = this.clock.now();
    const type = nodeType(typeName);
    if (this.inOutage(now)) throw new CapacityUnavailableError();
    if (this.nodes.aliveCount() >= L.maxAliveNodes) throw new NodeLimitExceededError(L.maxAliveNodes);

    const interruptible = opts.interruptible ?? false;
    const id = `node-${String(this.state.nextSeq('node_seq')).padStart(4, '0')}`;
    const node: ProviderNode = {
      id,
      type: type.name,
      gpus: type.gpus,
      interruptible,
      rateMicroPerHour: hourlyRate(type, interruptible),
      status: 'booting',
      launchedAt: now,
      readyAt: null,
      failedAt: null,
      reclaimAt: null,
      terminatedAt: null,
    };

    const boot = this.rng('boot');
    if (boot.next() < L.bootFailureRate) {
      this.clock.schedule(now + L.bootFailureAfterSeconds * SEC, 'provider.boot_failed', id);
    } else {
      this.clock.schedule(now + boot.int(L.bootMinSeconds, L.bootMaxSeconds) * SEC, 'provider.ready', id);
    }
    this.saveRng('boot', boot);

    if (interruptible) {
      const r = this.rng('reclaim');
      const reclaimAt = now + Math.max(L.minimumChargeSeconds, Math.round(r.exponential(L.meanHoursToReclaim) * 3600)) * SEC;
      this.saveRng('reclaim', r);
      node.reclaimAt = reclaimAt;
      this.clock.schedule(reclaimAt - L.reclaimNoticeSeconds * SEC, 'provider.reclaim_notice', id);
      this.clock.schedule(reclaimAt, 'provider.reclaimed', id);
    }

    this.nodes.save(node);
    return node;
  }

  /** terminate_node(node_id): billing stops now (subject to the 10-minute minimum). */
  terminateNode(nodeId: string): void {
    const node = this.mustGet(nodeId);
    if (node.status !== 'booting' && node.status !== 'ready') return;
    node.status = 'terminated';
    node.terminatedAt = this.clock.now();
    this.nodes.save(node);
  }

  getNode(nodeId: string): ProviderNode | undefined {
    return this.nodes.get(nodeId);
  }

  listNodes(): ProviderNode[] {
    return this.nodes.all();
  }

  aliveCount(): number {
    return this.nodes.aliveCount();
  }

  /** Force a CapacityUnavailable window (used by tests and the demo UI). */
  forceOutage(fromMs: number, toMs: number): void {
    this.state.set('forced_outage_start', fromMs);
    this.state.set('forced_outage_end', toMs);
  }

  inOutage(t: number): boolean {
    const fs = this.state.getNumber('forced_outage_start', -1);
    const fe = this.state.getNumber('forced_outage_end', -1);
    if (t >= fs && t < fe) return true;
    if (!this.options.outagesEnabled) return false;

    // Bursty outages: windows separated by exponential gaps, generated lazily from a
    // seeded stream so the same seed always yields the same outage calendar.
    let start = this.state.getNumber('outage_start', -1);
    let end = this.state.getNumber('outage_end', -1);
    if (start < 0) {
      end = t;
      start = Number.POSITIVE_INFINITY;
    }
    if (t >= end) {
      const r = this.rng('outage');
      while (t >= end) {
        start = end + Math.round(r.exponential(L.meanHoursBetweenOutages) * HOUR);
        end = start + r.int(L.outageMinMinutes, L.outageMaxMinutes) * MIN;
      }
      this.saveRng('outage', r);
      this.state.set('outage_start', start);
      this.state.set('outage_end', end);
    }
    return t >= start && t < end;
  }

  private finishBoot(id: string): void {
    const node = this.mustGet(id);
    if (node.status !== 'booting') return; // terminated while booting
    node.status = 'ready';
    node.readyAt = this.clock.now();
    this.nodes.save(node);
    this.listener?.onNodeReady(id);
  }

  private failBoot(id: string): void {
    const node = this.mustGet(id);
    if (node.status !== 'booting') return;
    node.status = 'failed';
    node.failedAt = this.clock.now();
    node.terminatedAt = node.failedAt;
    this.nodes.save(node);
    this.listener?.onNodeFailed(id);
  }

  private reclaimNotice(id: string): void {
    const node = this.mustGet(id);
    if (node.status === 'booting' || node.status === 'ready') this.listener?.onReclaimNotice(id);
  }

  private reclaim(id: string): void {
    const node = this.mustGet(id);
    if (node.status !== 'booting' && node.status !== 'ready') return;
    node.status = 'reclaimed';
    node.terminatedAt = this.clock.now();
    this.nodes.save(node);
    this.listener?.onNodeReclaimed(id);
  }

  private rng(stream: string): SeededRng {
    const saved = this.state.get(`rng_${stream}`);
    return new SeededRng(saved === undefined ? deriveSeed(this.options.seed, stream) : Number(saved));
  }

  private saveRng(stream: string, rng: SeededRng): void {
    this.state.set(`rng_${stream}`, rng.getState());
  }

  private mustGet(id: string): ProviderNode {
    const node = this.nodes.get(id);
    if (!node) throw new Error(`Unknown node ${id}`);
    return node;
  }
}
