import { Component, inject } from '@angular/core';
import { CurrencyPipe, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { BrokerStore } from '../core/broker-store';
import { PolicyBadge } from './policy-badge';

/** Cost per team for a time window; team totals always add up to the bill. */
@Component({
  selector: 'app-cost-report',
  imports: [CurrencyPipe, DecimalPipe, FormsModule, PolicyBadge],
  template: `
    <app-policy-badge />
    <form class="window" (ngSubmit)="apply()">
      <label>From (UTC) <input type="datetime-local" name="start" [(ngModel)]="start" /></label>
      <label>To (UTC) <input type="datetime-local" name="end" [(ngModel)]="end" /></label>
      <button type="submit">Apply</button>
      <button type="button" (click)="clear()">All time</button>
    </form>
    @if (store.cost(); as c) {
      <div class="summary">
        <div><span class="label">Cloud bill</span><strong>{{ c.bill.total_cost | currency }}</strong></div>
        <div><span class="label">Compute</span><strong>{{ c.bill.compute_cost | currency }}</strong></div>
        <div><span class="label">Idle</span><strong>{{ c.bill.idle_cost | currency }}</strong></div>
        <div><span class="label">Idle share</span><strong [class.bad]="c.bill.idle_cost_percent > 33">{{ c.bill.idle_cost_percent }}%</strong></div>
        <div><span class="label">Nodes billed</span><strong>{{ c.bill.node_count }}</strong></div>
      </div>
      @if (c.teams.length) {
        <table>
          <thead>
            <tr><th>Team</th><th class="num">Jobs</th><th class="num">GPU-hours</th><th class="num" title="GPU-hours of runs not cut short by a reclaim">Completed</th><th class="num" title="GPU-hours lost when an interruptible node was reclaimed">Preempted</th><th class="num">Requeued</th><th class="num">Compute</th><th class="num">Idle attributed</th><th class="num">Total</th><th>Share</th></tr>
          </thead>
          <tbody>
            @for (t of c.teams; track t.team) {
              <tr>
                <td>{{ t.team }}</td>
                <td class="num">{{ t.job_count }}</td>
                <td class="num">{{ t.gpu_hours | number: '1.0-2' }}</td>
                <td class="num">{{ t.completed_gpu_hours | number: '1.0-2' }}</td>
                <td class="num" [class.warn]="t.preempted_gpu_hours > 0">{{ t.preempted_gpu_hours | number: '1.0-2' }}</td>
                <td class="num">{{ t.requeued_jobs }}</td>
                <td class="num">{{ t.compute_cost | currency }}</td>
                <td class="num">{{ t.attributed_idle_cost | currency }}</td>
                <td class="num"><strong>{{ t.total_cost | currency }}</strong></td>
                <td class="share"><span [style.width.%]="share(t.total_cost, c.bill.total_cost)"></span></td>
              </tr>
            }
          </tbody>
          <tfoot>
            <tr><td>Total</td><td></td><td></td><td></td><td class="num">{{ c.bill.preempted_gpu_hours | number: '1.0-2' }}</td><td class="num">{{ c.bill.requeued_jobs }}</td><td></td><td></td><td class="num"><strong>{{ c.bill.total_cost | currency }}</strong></td><td></td></tr>
          </tfoot>
        </table>
      } @else {
        <p class="muted">No cost in this window.</p>
      }
      <p class="muted note">
        Idle time on a node (boot, idle, unused GPUs, the 10-minute minimum) is charged to the teams that used that node, in proportion to their use.
        Nodes nobody used (failed boots) are shared across all active teams.
      </p>
    }
  `,
  styles: `
    .window { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: flex-end; margin-bottom: 0.8rem; }
    .window label { display: flex; flex-direction: column; font-size: 0.8rem; color: var(--muted); gap: 0.2rem; }
    .summary { display: flex; flex-wrap: wrap; gap: 1.5rem; margin-bottom: 0.8rem; }
    .summary div { display: flex; flex-direction: column; }
    .summary strong { font-size: 1.15rem; font-variant-numeric: tabular-nums; }
    .label { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
    .share { width: 20%; }
    .share span { display: block; height: 0.6rem; background: var(--accent); border-radius: 2px; }
    .bad { color: var(--bad); }
    .warn { color: var(--warn); }
    .note { font-size: 0.78rem; margin-top: 0.6rem; }
    tfoot td { border-top: 2px solid var(--border); }
  `,
})
export class CostReportPanel {
  protected readonly store = inject(BrokerStore);
  protected start = '';
  protected end = '';

  protected apply(): void {
    this.store.costWindow.set({ start: toIso(this.start), end: toIso(this.end) });
    this.store.refresh();
  }
  protected clear(): void {
    this.start = this.end = '';
    this.apply();
  }
  protected share(part: number, total: number): number {
    return total > 0 ? (100 * part) / total : 0;
  }
}

/** datetime-local values have no zone; the UI treats them as UTC like the rest of the page. */
function toIso(local: string): string | undefined {
  return local ? new Date(local + 'Z').toISOString() : undefined;
}
