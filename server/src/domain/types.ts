/** Core domain types shared by the broker, scheduler, billing and API layers. */

export const VALID_GPUS = [1, 2, 4, 8] as const;
export type GpuCount = (typeof VALID_GPUS)[number];

export const PRIORITIES = ['low', 'normal', 'high'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const OUTCOMES = ['succeeded', 'failed', 'cancelled'] as const;
export type Outcome = (typeof OUTCOMES)[number];

export type JobStatus = 'queued' | 'running' | Outcome;
export const TERMINAL_STATUSES: readonly JobStatus[] = OUTCOMES;

export type IsolationMode = 'shared' | 'isolated';

export interface Job {
  id: string;
  idempotencyKey: string;
  team: string;
  gpus: GpuCount;
  estimatedMinutes: number;
  /** Simulation only: how long the job really runs. Never used for scheduling. */
  actualMinutes: number | null;
  /** Simulation only: the outcome reported when the job ends at actualMinutes. */
  plannedOutcome: Outcome | null;
  priority: Priority;
  status: JobStatus;
  submittedAt: number;
  /** First time the job started running (wait time = firstStartedAt - submittedAt). */
  firstStartedAt: number | null;
  /** Start of the current run (differs from firstStartedAt after a requeue). */
  startedAt: number | null;
  /** When the current run will end (simulated completion). */
  endsAt: number | null;
  endedAt: number | null;
  nodeId: string | null;
  /** Times the job was requeued because its interruptible node was reclaimed. */
  requeues: number;
}

export type NodeStatus = 'booting' | 'ready' | 'draining' | 'terminated' | 'failed';
export const ALIVE_NODE_STATUSES: readonly NodeStatus[] = ['booting', 'ready', 'draining'];

/** The broker's view of a node (the provider keeps its own billing record). */
export interface BrokerNode {
  id: string;
  type: string;
  gpus: number;
  interruptible: boolean;
  status: NodeStatus;
  launchedAt: number;
  readyAt: number | null;
  endedAt: number | null;
  /** Team the node was launched for; used for isolation and same-team packing. */
  ownerTeam: string | null;
  /** Set while the node is ready with no running jobs. */
  idleSince: number | null;
}

/** Allocation end reason for a run cut short because its interruptible node was reclaimed. */
export const RECLAIMED = 'reclaimed';

/** One continuous run of a job on a node. A requeued job has several. */
export interface Allocation {
  id: number;
  jobId: string;
  nodeId: string;
  team: string;
  gpus: number;
  startedAt: number;
  endedAt: number | null;
  endReason: string | null;
}
