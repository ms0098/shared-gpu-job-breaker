import { Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ApiService } from '../core/api.service';
import { BrokerStore } from '../core/broker-store';

/** Queued and running jobs (with cancel), plus recently finished ones. */
@Component({
  selector: 'app-queue-table',
  imports: [DatePipe],
  template: `
    <div class="tabs">
      <button [class.active]="view() === 'active'" (click)="view.set('active')">Active ({{ store.activeJobs().length }})</button>
      <button [class.active]="view() === 'done'" (click)="view.set('done')">Recently finished</button>
    </div>
    @let rows = view() === 'active' ? store.activeJobs() : store.finishedJobs();
    @if (rows.length === 0) {
      <p class="muted empty">{{ view() === 'active' ? 'The queue is empty.' : 'No finished jobs yet.' }}</p>
    } @else {
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th>Job</th><th>Team</th><th>GPUs</th><th>Priority</th><th>Status</th><th>Node</th>
              <th>Submitted</th><th class="num">Wait (min)</th><th class="num">Est / actual</th><th></th>
            </tr>
          </thead>
          <tbody>
            @for (j of rows; track j.id) {
              <tr>
                <td class="mono">{{ j.id }}</td>
                <td>{{ j.team }}</td>
                <td class="num">{{ j.gpus }}</td>
                <td><span class="pill prio-{{ j.priority }}">{{ j.priority }}</span></td>
                <td>
                  <span class="pill status-{{ j.status }}">{{ j.status }}</span>
                  @if (j.requeues) {
                    <span class="muted" title="Requeued after an interruptible node was reclaimed"> ↻{{ j.requeues }}</span>
                  }
                </td>
                <td class="mono">{{ j.node_id ?? '—' }}</td>
                <td>{{ j.submitted_at | date: 'd MMM HH:mm' : 'UTC' }}</td>
                <td class="num">{{ j.wait_minutes }}</td>
                <td class="num">{{ j.estimated_minutes }} / {{ j.actual_minutes ?? '—' }}</td>
                <td>
                  @if (j.status === 'queued' || j.status === 'running') {
                    <button class="small" (click)="cancel(j.id)">Cancel</button>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
  `,
  styles: `
    .tabs { display: flex; gap: 0.4rem; margin-bottom: 0.6rem; }
    .tabs button.active { background: var(--accent); color: white; border-color: var(--accent); }
    .scroll { max-height: 26rem; overflow: auto; }
    .empty { padding: 1rem 0; }
  `,
})
export class QueueTable {
  protected readonly store = inject(BrokerStore);
  private readonly api = inject(ApiService);
  protected readonly view = signal<'active' | 'done'>('active');

  protected cancel(id: string): void {
    this.store.run(this.api.cancel(id));
  }
}
