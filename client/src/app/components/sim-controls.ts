import { Component, computed, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ApiService } from '../core/api.service';
import { BrokerStore } from '../core/broker-store';

/** Simulated clock and policy controls. Time only moves when you press a button. */
@Component({
  selector: 'app-sim-controls',
  imports: [DatePipe],
  template: `
    @if (store.state(); as s) {
      <div class="bar">
        <div class="clock">
          <span class="label">Simulated time (UTC)</span>
          <strong>{{ s.sim_time | date: 'EEE d MMM yyyy, HH:mm:ss' : 'UTC' }}</strong>
          @if (s.next_event_at) {
            <span class="muted">next event {{ s.next_event_at | date: 'HH:mm:ss' : 'UTC' }}</span>
          }
        </div>
        <div class="group">
          @for (m of steps; track m) {
            <button (click)="advance(m)" [disabled]="store.busy()">+{{ label(m) }}</button>
          }
          <button (click)="runIdle()" [disabled]="store.busy()" title="Fire every pending event">Run until idle</button>
        </div>
        <div class="group">
          <label>
            Isolation
            <select [value]="s.config.isolation_mode" (change)="setIsolation($any($event.target).value)">
              <option value="shared">shared (bin-pack teams)</option>
              <option value="isolated">isolated (one team per node)</option>
            </select>
          </label>
          <label>
            Idle timeout
            <input type="number" min="0" max="240" [value]="s.config.idle_timeout_minutes" (change)="setIdle($any($event.target).value)" />
            min
          </label>
          <label class="check">
            <input type="checkbox" [checked]="s.config.allow_interruptible" (change)="setInterruptible($any($event.target).checked)" />
            interruptible for low priority
          </label>
          <button class="warn" (click)="outage()" [disabled]="store.busy()" title="Make launch_node fail with CapacityUnavailable">Force 30-min outage</button>
        </div>
        <div class="status">
          @if (s.provider_in_outage) {
            <span class="pill bad">provider outage</span>
          }
          @if (s.launch_backoff_until) {
            <span class="pill warn">launch backoff until {{ s.launch_backoff_until | date: 'HH:mm' : 'UTC' }}</span>
          }
          <span class="pill">{{ s.capacity_errors }} capacity errors</span>
          <span class="pill">{{ gpus() }}</span>
        </div>
      </div>
    }
  `,
  styles: `
    .bar { display: flex; flex-wrap: wrap; gap: 0.75rem 1.5rem; align-items: center; }
    .clock { display: flex; flex-direction: column; min-width: 15rem; }
    .clock strong { font-size: 1.1rem; font-variant-numeric: tabular-nums; }
    .label { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
    .group { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
    label { display: flex; gap: 0.35rem; align-items: center; font-size: 0.85rem; }
    input[type='number'] { width: 4rem; }
    .status { display: flex; flex-wrap: wrap; gap: 0.4rem; }
  `,
})
export class SimControls {
  protected readonly store = inject(BrokerStore);
  private readonly api = inject(ApiService);
  protected readonly steps = [5, 30, 120, 720];
  protected readonly gpus = computed(() => {
    const g = this.store.gpuTotals();
    return `${g.used}/${g.total} GPUs busy on ${this.store.nodes().length}/10 nodes`;
  });

  protected label(m: number): string {
    return m >= 60 ? `${m / 60}h` : `${m}m`;
  }
  protected advance(m: number): void {
    this.store.run(this.api.advance(m));
  }
  protected runIdle(): void {
    this.store.run(this.api.runUntilIdle());
  }
  protected setIsolation(mode: 'shared' | 'isolated'): void {
    this.store.run(this.api.updateConfig({ isolation_mode: mode }));
  }
  protected setIdle(v: string): void {
    const n = Number(v);
    if (Number.isInteger(n) && n >= 0) this.store.run(this.api.updateConfig({ idle_timeout_minutes: n }));
  }
  protected setInterruptible(on: boolean): void {
    this.store.run(this.api.updateConfig({ allow_interruptible: on }));
  }
  protected outage(): void {
    this.store.run(this.api.forceOutage(30));
  }
}
