import { Component, inject, signal } from '@angular/core';
import { CurrencyPipe, DecimalPipe, KeyValuePipe } from '@angular/common';
import { ApiService } from '../core/api.service';
import { BrokerStore } from '../core/broker-store';
import type { ReplaySummary } from '../core/models';
import { PolicyBadge } from './policy-badge';

/** Runs the bundled trace through every policy (in separate in-memory brokers). */
@Component({
  selector: 'app-replay-panel',
  imports: [CurrencyPipe, DecimalPipe, KeyValuePipe, PolicyBadge],
  template: `
    <app-policy-badge />
    <div class="row">
      <button class="primary" (click)="run()" [disabled]="running()">{{ running() ? 'Replaying…' : 'Replay 01a_trace.csv' }}</button>
      <span class="muted">Does not touch the live queue. Same seed for every policy, so only the policy differs.</span>
    </div>
    @if (result(); as r) {
      <p class="clean">
        {{ r.trace.valid_rows }} rows replayed · {{ r.trace.duplicates_skipped }} duplicates skipped ·
        {{ r.trace.invalid_rejected }} invalid rejected ({{ invalidSummary(r) }}) ·
        {{ r.trace.offset_timestamps_normalized }} offsets normalised to UTC · {{ r.trace.out_of_order_rows }} out-of-order rows sorted
      </p>

      <h3>Key findings &amp; trade-offs</h3>
      <ul class="findings">
        <li>
          <strong>Cold-start floor.</strong> Overall p50 waits of {{ r.findings.cold_start.p50_range[0] }}–{{ r.findings.cold_start.p50_range[1] }} min
          sit at the {{ r.findings.cold_start.boot_minutes[0] }}–{{ r.findings.cold_start.boot_minutes[1] }} min node boot window: a job with no warm node waits at least one boot.
        </li>
        @if (r.findings.burst; as b) {
          <li>
            <strong>{{ b.window_start.slice(0, 10) }} {{ b.team }} burst.</strong> {{ b.jobs }} jobs ({{ b.gpus_requested }} GPUs, ~{{ b.mean_actual_minutes | number: '1.0-0' }} min)
            within {{ b.window_minutes }} min exceed the {{ b.fleet_gpu_cap }}-GPU (10-node) cap, so they run in waves.
            {{ b.team }} p50:
            @for (e of b.team_p50_by_policy | keyvalue: keepOrder; track e.key; let last = $last) {
              {{ e.value }} min {{ e.key }}{{ last ? '.' : ',' }}
            }
          </li>
        }
        @if (r.findings.interruptible; as i) {
          <li>
            <strong>Interruptible trade-off.</strong> Low priority is {{ i.low_priority_gpu_hour_share_pct }}% of trace GPU-hours.
            {{ i.interruptible_policy }} vs {{ i.baseline_policy }}: compute −{{ i.compute_savings_pct }}%, total bill −{{ i.total_savings_pct }}%.
            Requeued: low {{ i.requeued_by_priority.low }}, normal {{ i.requeued_by_priority.normal }}, high {{ i.requeued_by_priority.high }}
            ({{ i.preempted_gpu_hours | number: '1.0-1' }} GPU-h redone).
          </li>
        }
      </ul>

      <table>
        <thead>
          <tr>
            <th>Policy</th><th class="num">Total cost</th><th class="num">Idle %</th><th class="num">p50 / p90 / p99 wait</th>
            <th class="num">Started ≤10 min</th><th class="num">Nodes</th>
            <th class="num" title="Requeued jobs by priority: low / normal / high">Requeued L/N/H</th>
            <th class="num">Preempted GPU-h</th>
          </tr>
        </thead>
        <tbody>
          @for (p of r.results; track p.policy) {
            <tr [class.selected]="p.policy === selected()" (click)="selected.set(p.policy)">
              <td><strong>{{ p.policy }}</strong></td>
              <td class="num">{{ p.total_cost | currency }}</td>
              <td class="num">{{ p.idle_cost_percent }}%</td>
              <td class="num">{{ p.overall.p50_wait_min }} / {{ p.overall.p90_wait_min }} / {{ p.overall.p99_wait_min }}</td>
              <td class="num">{{ p.overall.started_within_10_min_pct }}%</td>
              <td class="num">{{ p.nodes_launched }}</td>
              <td class="num">{{ p.requeued_by_priority.low }} / {{ p.requeued_by_priority.normal }} / {{ p.requeued_by_priority.high }}</td>
              <td class="num">{{ p.preempted_gpu_hours | number: '1.0-1' }}</td>
            </tr>
          }
        </tbody>
      </table>
      @for (p of r.results; track p.policy) {
        @if (p.policy === selected()) {
          <h3>Per team — {{ p.policy }} <span class="muted">(click a policy above to switch)</span></h3>
          <table>
            <thead>
              <tr>
                <th>Team</th><th class="num">Jobs</th><th class="num">p50</th><th class="num">p90</th><th class="num">p99</th>
                <th class="num">Started ≤10 min</th><th class="num">GPU-h</th><th class="num">Completed</th>
                <th class="num">Preempted</th><th class="num">Requeued</th><th class="num">Cost</th>
              </tr>
            </thead>
            <tbody>
              @for (t of p.teams; track t.team) {
                <tr>
                  <td>{{ t.team }}</td>
                  <td class="num">{{ t.jobs }}</td>
                  <td class="num">{{ t.p50_wait_min }}</td>
                  <td class="num">{{ t.p90_wait_min }}</td>
                  <td class="num">{{ t.p99_wait_min }}</td>
                  <td class="num">{{ t.started_within_10_min_pct }}%</td>
                  <td class="num">{{ t.gpu_hours | number: '1.0-1' }}</td>
                  <td class="num">{{ t.completed_gpu_hours | number: '1.0-1' }}</td>
                  <td class="num">{{ t.preempted_gpu_hours | number: '1.0-1' }}</td>
                  <td class="num">{{ t.requeued_jobs }}</td>
                  <td class="num">{{ t.total_cost | currency }}</td>
                </tr>
              }
            </tbody>
          </table>
        }
      }
    }
  `,
  styles: `
    .row { display: flex; flex-wrap: wrap; gap: 0.8rem; align-items: center; margin-bottom: 0.6rem; }
    .clean { font-size: 0.85rem; }
    .findings { font-size: 0.85rem; padding-left: 1.1rem; margin: 0 0 0.8rem; }
    .findings li { margin-bottom: 0.35rem; }
    tbody tr { cursor: pointer; }
    tr.selected td { background: var(--highlight); }
    h3 { font-size: 0.95rem; margin: 1rem 0 0.4rem; }
  `,
})
export class ReplayPanel {
  private readonly api = inject(ApiService);
  private readonly store = inject(BrokerStore);
  protected readonly result = signal<ReplaySummary | null>(null);
  protected readonly running = signal(false);
  protected readonly selected = signal('shared');
  /** Keep policies in the order the server returned them. */
  protected readonly keepOrder = () => 0;

  protected run(): void {
    this.running.set(true);
    this.api.replay().subscribe({
      next: (r) => {
        this.result.set(r);
        this.running.set(false);
      },
      error: () => {
        this.store.error.set('Replay failed');
        this.running.set(false);
      },
    });
  }

  protected invalidSummary(r: ReplaySummary): string {
    return r.trace.invalid.map((i) => `line ${i.line}: ${i.reason}`).join('; ');
  }
}
