import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { forkJoin, type Observable } from 'rxjs';
import { ApiService } from './api.service';
import type { BrokerNode, BrokerState, CostReport, Job } from './models';

const POLL_MS = 2000;

/**
 * Single source of UI state. Polls the API every 2 s (and right after every action)
 * and exposes the results as signals, so components stay simple and declarative.
 */
@Injectable({ providedIn: 'root' })
export class BrokerStore {
  private readonly api = inject(ApiService);
  private timer: ReturnType<typeof setInterval> | null = null;

  readonly state = signal<BrokerState | null>(null);
  readonly jobs = signal<Job[]>([]);
  readonly nodes = signal<BrokerNode[]>([]);
  readonly cost = signal<CostReport | null>(null);
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);
  readonly costWindow = signal<{ start?: string; end?: string }>({});

  readonly activeJobs = computed(() =>
    this.jobs()
      .filter((j) => j.status === 'queued' || j.status === 'running')
      .sort((a, b) => (a.status === b.status ? a.submitted_at.localeCompare(b.submitted_at) : a.status === 'running' ? -1 : 1)),
  );
  readonly finishedJobs = computed(() => this.jobs().filter((j) => j.status !== 'queued' && j.status !== 'running').slice(0, 50));
  readonly gpuTotals = computed(() => {
    const nodes = this.nodes();
    return { used: nodes.reduce((s, n) => s + n.used_gpus, 0), total: nodes.reduce((s, n) => s + n.gpus, 0) };
  });

  start(): void {
    this.refresh();
    this.timer ??= setInterval(() => this.refresh(), POLL_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  refresh(): void {
    const w = this.costWindow();
    forkJoin({ state: this.api.state(), jobs: this.api.jobs(), nodes: this.api.nodes(), cost: this.api.cost(w.start, w.end) }).subscribe({
      next: (r) => {
        this.state.set(r.state);
        this.jobs.set(r.jobs.jobs);
        this.nodes.set(r.nodes.nodes);
        this.cost.set(r.cost);
        this.error.set(null);
      },
      error: (e: unknown) => this.error.set(describe(e)),
    });
  }

  /** Run an action, then refresh. Errors are shown in the banner. */
  run<T>(action: Observable<T>, onDone?: (value: T) => void): void {
    this.busy.set(true);
    action.subscribe({
      next: (v) => onDone?.(v),
      error: (e: unknown) => {
        this.error.set(describe(e));
        this.busy.set(false);
      },
      complete: () => {
        this.busy.set(false);
        this.refresh();
      },
    });
  }
}

function describe(e: unknown): string {
  if (e instanceof HttpErrorResponse) {
    const body = e.error as { error?: string; details?: string[] } | null;
    if (body?.error) return [body.error, ...(body.details ?? [])].join(' — ');
    return e.status === 0 ? 'Cannot reach the broker API (is the server running on :3000?)' : e.message;
  }
  return String(e);
}
