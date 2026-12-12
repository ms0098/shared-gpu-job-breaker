import type { BrokerConfig } from '../config.js';
import type { BrokerNode, Job } from '../domain/types.js';
import { CapacityUnavailableError, NodeLimitExceededError } from '../provider/errors.js';
import { PROVIDER_LIMITS } from '../provider/limits.js';
import type { NodeType } from '../provider/catalog.js';
import { bestFit, chooseNodeType, wantsInterruptible, type NodeSlot } from './placement.js';
import { orderQueue } from './queueOrder.js';

/** What a scheduling pass reads and does. Implemented by the Broker. */
export interface SchedulerContext {
  now(): number;
  config(): BrokerConfig;
  queuedJobs(): Job[];
  aliveNodes(): BrokerNode[];
  openAllocations(): { nodeId: string; team: string; gpus: number }[];
  startJob(job: Job, nodeId: string): void;
  /** Launch through the provider; throws CapacityUnavailableError / NodeLimitExceededError. */
  launchNode(type: NodeType, interruptible: boolean, ownerTeam: string): BrokerNode;
  terminateNode(nodeId: string, reason: string): void;
  launchesBlocked(): boolean;
  onCapacityUnavailable(): void;
  onLaunchSucceeded(): void;
}

/**
 * One scheduling pass. It is cheap and idempotent, so the broker runs it after every
 * event and API call instead of tracking what changed.
 *
 *  1. Order the queue by priority + aging.
 *  2. Fairness, only while more than `teamCapQueueDepth` jobs wait: a team holding
 *     at least `teamSoftCapShare` of the current fleet's GPUs (running + reserved) is
 *     "over share". Its jobs go after everyone else's in the pass; they may fill GPUs
 *     that are free anyway, launch nodes only if no other team is left waiting, and
 *     never launch into the last `fairnessReservedNodes` node slots, so a team that
 *     shows up during someone's burst can always get a node within one boot time.
 *  3. Each job goes to the best-fit ready node, else is reserved on a booting node
 *     (so one launch is not repeated every pass), else triggers a launch.
 */
export class Scheduler {
  constructor(private readonly ctx: SchedulerContext) {}

  runPass(): void {
    const queued = this.ctx.queuedJobs();
    if (queued.length === 0) return;
    const cfg = this.ctx.config();
    const now = this.ctx.now();

    const slots = this.buildSlots();
    const teamGpus = new Map<string, number>();
    for (const a of this.ctx.openAllocations()) teamGpus.set(a.team, (teamGpus.get(a.team) ?? 0) + a.gpus);

    const deep = queued.length > cfg.teamCapQueueDepth;
    const ordered = orderQueue(queued, now, cfg.agingMinutesPerLevel);
    const startedNow = new Set<string>();
    const reservedFrom = PROVIDER_LIMITS.maxAliveNodes - cfg.fairnessReservedNodes;
    let launchesBlocked = this.ctx.launchesBlocked();

    const overShare = (team: string): boolean => {
      if (!deep) return false;
      const fleet = slots.reduce((sum, s) => sum + s.gpus, 0);
      return fleet > 0 && (teamGpus.get(team) ?? 0) >= cfg.teamSoftCapShare * fleet;
    };

    const place = (job: Job, mayLaunch: boolean): boolean => {
      const ready = bestFit(slots.filter((s) => s.status === 'ready'), job, cfg.isolationMode, cfg.allowInterruptible);
      if (ready) {
        this.ctx.startJob(job, ready.id);
        startedNow.add(job.id);
        this.reserve(ready, job);
        return true;
      }
      const booting = bestFit(slots.filter((s) => s.status === 'booting'), job, cfg.isolationMode, cfg.allowInterruptible);
      if (booting) {
        this.reserve(booting, job);
        return true;
      }
      if (!mayLaunch || launchesBlocked) return false;
      if (overShare(job.team) && this.ctx.aliveNodes().length >= reservedFrom) return false;

      // Size the node for the whole compatible backlog (including jobs reserved on
      // booting nodes): when a burst arrives one job at a time, capacity then grows
      // gpu-s -> gpu-m -> gpu-l instead of one small node per submission.
      const demand = ordered
        .filter((o) => !startedNow.has(o.id) && this.compatible(o, job, cfg))
        .reduce((sum, o) => sum + o.gpus, 0);
      const type = chooseNodeType(job, demand);
      if (!this.makeRoomForLaunch(slots)) return false;
      try {
        const node = this.ctx.launchNode(type, wantsInterruptible(job, cfg.allowInterruptible), job.team);
        this.ctx.onLaunchSucceeded();
        const slot = this.toSlot(node, 0, new Set());
        slots.push(slot);
        this.reserve(slot, job);
        return true;
      } catch (err) {
        if (err instanceof CapacityUnavailableError) {
          this.ctx.onCapacityUnavailable();
          launchesBlocked = true;
          return false;
        }
        if (err instanceof NodeLimitExceededError) {
          launchesBlocked = true;
          return false;
        }
        throw err;
      }
    };

    const tryPlace = (job: Job, mayLaunch: boolean): boolean => {
      if (!place(job, mayLaunch)) return false;
      teamGpus.set(job.team, (teamGpus.get(job.team) ?? 0) + job.gpus);
      return true;
    };

    const deferred: Job[] = [];
    let othersWaiting = false;
    for (const job of ordered) {
      if (overShare(job.team)) deferred.push(job);
      else if (!tryPlace(job, true)) othersWaiting = true;
    }
    for (const job of deferred) tryPlace(job, !othersWaiting);
  }

  private compatible(a: Job, b: Job, cfg: BrokerConfig): boolean {
    if (wantsInterruptible(a, cfg.allowInterruptible) !== wantsInterruptible(b, cfg.allowInterruptible)) return false;
    return cfg.isolationMode === 'shared' || a.team === b.team;
  }

  private reserve(slot: NodeSlot, job: Job): void {
    slot.free -= job.gpus;
    slot.teams.add(job.team);
  }

  /**
   * At the 10-node cap, a launch is only possible by giving back an empty ready node
   * (it could not fit the job, or best-fit would have used it). Its 10-minute minimum is
   * already paid, so freeing the slot costs nothing extra.
   */
  private makeRoomForLaunch(slots: NodeSlot[]): boolean {
    if (this.ctx.aliveNodes().length < PROVIDER_LIMITS.maxAliveNodes) return true;
    const victim = slots
      .filter((s) => s.status === 'ready' && s.teams.size === 0 && s.free === s.gpus)
      .sort((a, b) => a.gpus - b.gpus || a.id.localeCompare(b.id))[0];
    if (!victim) return false;
    this.ctx.terminateNode(victim.id, 'freed slot at node cap');
    slots.splice(slots.indexOf(victim), 1);
    return true;
  }

  private buildSlots(): NodeSlot[] {
    const used = new Map<string, number>();
    const teams = new Map<string, Set<string>>();
    for (const a of this.ctx.openAllocations()) {
      used.set(a.nodeId, (used.get(a.nodeId) ?? 0) + a.gpus);
      const set = teams.get(a.nodeId) ?? new Set<string>();
      set.add(a.team);
      teams.set(a.nodeId, set);
    }
    return this.ctx
      .aliveNodes()
      .filter((n) => n.status === 'ready' || n.status === 'booting')
      .map((n) => this.toSlot(n, used.get(n.id) ?? 0, teams.get(n.id) ?? new Set()));
  }

  private toSlot(n: BrokerNode, used: number, teams: Set<string>): NodeSlot {
    return {
      id: n.id,
      gpus: n.gpus,
      free: n.gpus - used,
      status: n.status === 'ready' ? 'ready' : 'booting',
      interruptible: n.interruptible,
      ownerTeam: n.ownerTeam,
      teams,
    };
  }
}
