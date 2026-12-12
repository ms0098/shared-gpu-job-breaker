import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { BrokerConfig, BrokerNode, BrokerState, CostReport, Job, ReplaySummary, SubmitJob } from './models';

/** Thin typed wrapper over the broker REST API. */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);

  state() {
    return this.http.get<BrokerState>('/api/state');
  }

  jobs(limit = 300) {
    return this.http.get<{ jobs: Job[]; counts: Record<string, number> }>('/api/jobs', { params: { limit } });
  }

  nodes() {
    return this.http.get<{ nodes: BrokerNode[] }>('/api/nodes');
  }

  cost(start?: string, end?: string) {
    let params = new HttpParams();
    if (start) params = params.set('start', start);
    if (end) params = params.set('end', end);
    return this.http.get<CostReport>('/api/cost', { params });
  }

  submit(job: SubmitJob) {
    return this.http.post<Job>('/api/jobs', job);
  }

  cancel(id: string) {
    return this.http.post<Job>(`/api/jobs/${encodeURIComponent(id)}/cancel`, {});
  }

  advance(minutes: number) {
    return this.http.post<BrokerState>('/api/clock/advance', { minutes });
  }

  runUntilIdle() {
    return this.http.post<BrokerState>('/api/clock/advance', { until_idle: true });
  }

  updateConfig(patch: Partial<BrokerConfig>) {
    return this.http.patch<BrokerConfig>('/api/config', patch);
  }

  forceOutage(minutes: number) {
    return this.http.post<BrokerState>('/api/provider/outage', { minutes });
  }

  replay() {
    return this.http.post<ReplaySummary>('/api/replay', {});
  }
}
