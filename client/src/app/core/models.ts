/** Shapes returned by the broker HTTP API (see the README for the full contract). */
export type Priority = 'low' | 'normal' | 'high';
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface Job {
  id: string;
  idempotency_key: string;
  team: string;
  gpus: number;
  estimated_minutes: number;
  actual_minutes: number | null;
  priority: Priority;
  status: JobStatus;
  node_id: string | null;
  submitted_at: string;
  started_at: string | null;
  ends_at: string | null;
  ended_at: string | null;
  wait_minutes: number;
  requeues: number;
}

export interface BrokerNode {
  id: string;
  type: string;
  gpus: number;
  used_gpus: number;
  interruptible: boolean;
  status: 'booting' | 'ready' | 'draining' | 'terminated' | 'failed';
  owner_team: string | null;
  launched_at: string;
  ready_at: string | null;
  ended_at: string | null;
  idle_minutes: number | null;
  alive_minutes: number;
}

export interface BrokerConfig {
  isolation_mode: 'shared' | 'isolated';
  idle_timeout_minutes: number;
  allow_interruptible: boolean;
  aging_minutes_per_level: number;
  team_soft_cap_share: number;
  seed: number;
}

export interface BrokerState {
  sim_time: string;
  sim_clock_ms: number;
  next_event_at: string | null;
  job_counts: Partial<Record<JobStatus, number>>;
  alive_nodes: number;
  provider_in_outage: boolean;
  launch_backoff_until: string | null;
  capacity_errors: number;
  config: BrokerConfig;
}

export interface TeamCost {
  team: string;
  job_count: number;
  gpu_hours: number;
  compute_cost: number;
  attributed_idle_cost: number;
  total_cost: number;
}

export interface CostReport {
  window: { start: string; end: string };
  teams: TeamCost[];
  bill: {
    total_cost: number;
    compute_cost: number;
    idle_cost: number;
    idle_cost_percent: number;
    node_count: number;
  };
}

export interface SubmitJob {
  team: string;
  gpus: number;
  estimated_minutes: number;
  priority: Priority;
  idempotency_key: string;
  actual_minutes?: number;
}

export interface TeamWaitStats {
  team: string;
  jobs: number;
  p50_wait_min: number;
  p90_wait_min: number;
  p99_wait_min: number;
  max_wait_min: number;
  started_within_10_min_pct: number;
  total_cost: number;
}

export interface PolicyResult {
  policy: string;
  teams: TeamWaitStats[];
  overall: Omit<TeamWaitStats, 'team' | 'total_cost'>;
  total_cost: number;
  idle_cost: number;
  idle_cost_percent: number;
  nodes_launched: number;
  failed_boots: number;
  capacity_errors: number;
  requeued_jobs: number;
  attribution_drift_units: number;
}

export interface ReplaySummary {
  trace: {
    valid_rows: number;
    duplicates_skipped: number;
    invalid_rejected: number;
    offset_timestamps_normalized: number;
    out_of_order_rows: number;
    invalid: { line: number; reason: string; raw: string }[];
    duplicates: { line: number; duplicateOfLine: number; raw: string }[];
  };
  results: PolicyResult[];
}
