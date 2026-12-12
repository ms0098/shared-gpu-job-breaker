import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { BrokerStore } from '../core/broker-store';
import type { Priority } from '../core/models';

/** Job submission form. A fresh idempotency key is generated per submission. */
@Component({
  selector: 'app-submit-job',
  imports: [FormsModule],
  template: `
    <form (ngSubmit)="submit()" class="form">
      <label>Team <input name="team" [(ngModel)]="team" required maxlength="64" /></label>
      <label>
        GPUs
        <select name="gpus" [(ngModel)]="gpus">
          @for (g of gpuOptions; track g) {
            <option [ngValue]="g">{{ g }}</option>
          }
        </select>
      </label>
      <label>Estimate (min) <input name="est" type="number" min="1" [(ngModel)]="estimated" required /></label>
      <label title="Simulation only: when the job really ends. Defaults to the estimate.">
        Actual (min) <input name="act" type="number" min="0" [(ngModel)]="actual" placeholder="= estimate" />
      </label>
      <label>
        Priority
        <select name="priority" [(ngModel)]="priority">
          <option value="high">high</option>
          <option value="normal">normal</option>
          <option value="low">low</option>
        </select>
      </label>
      <label>Count <input name="count" type="number" min="1" max="50" [(ngModel)]="count" /></label>
      <button type="submit" class="primary" [disabled]="store.busy() || !team.trim()">Submit</button>
      @if (message()) {
        <span class="muted">{{ message() }}</span>
      }
    </form>
  `,
  styles: `
    .form { display: flex; flex-wrap: wrap; gap: 0.6rem 1rem; align-items: flex-end; }
    label { display: flex; flex-direction: column; font-size: 0.8rem; color: var(--muted); gap: 0.2rem; }
    input, select { min-width: 5.5rem; }
    input[name='team'] { min-width: 8rem; }
  `,
})
export class SubmitJob {
  protected readonly store = inject(BrokerStore);
  private readonly api = inject(ApiService);
  protected readonly gpuOptions = [1, 2, 4, 8];
  protected readonly message = signal('');

  protected team = 'vision';
  protected gpus = 1;
  protected estimated = 30;
  protected actual: number | null = null;
  protected priority: Priority = 'normal';
  protected count = 1;

  protected submit(): void {
    const n = Math.max(1, Math.min(50, Math.floor(this.count || 1)));
    for (let i = 0; i < n; i++) {
      this.store.run(
        this.api.submit({
          team: this.team.trim(),
          gpus: this.gpus,
          estimated_minutes: this.estimated,
          priority: this.priority,
          idempotency_key: crypto.randomUUID(),
          ...(this.actual !== null && this.actual >= 0 ? { actual_minutes: this.actual } : {}),
        }),
        (job) => this.message.set(`Submitted ${job.id}${n > 1 ? ` (+${n - 1} more)` : ''}`),
      );
    }
  }
}
