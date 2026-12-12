import { Component, computed, inject } from '@angular/core';
import { BrokerStore } from '../core/broker-store';

/** States the interruptible routing rule, and whether it is on right now. */
@Component({
  selector: 'app-policy-badge',
  template: `
    <div class="badge" role="note">
      <span class="pill" [class.on]="enabled()">interruptible {{ enabled() ? 'ON' : 'OFF' }}</span>
      <span>
        Only <strong>low</strong>-priority jobs may run on interruptible nodes (35% price, 2-min reclaim notice).
        <strong>normal</strong> and <strong>high</strong> always run on-demand and are never preempted.
        A reclaimed job is requeued and retried on-demand.
      </span>
    </div>
  `,
  styles: `
    .badge { display: flex; gap: 0.6rem; align-items: flex-start; font-size: 0.8rem; color: var(--muted);
      border: 1px dashed var(--border); border-radius: 8px; padding: 0.45rem 0.6rem; margin-bottom: 0.8rem; }
    .pill.on { background: rgba(183, 121, 31, 0.15); color: var(--warn); }
    strong { color: var(--text); font-weight: 600; }
  `,
})
export class PolicyBadge {
  private readonly store = inject(BrokerStore);
  protected readonly enabled = computed(() => this.store.state()?.config.allow_interruptible ?? false);
}
