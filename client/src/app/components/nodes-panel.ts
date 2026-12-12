import { Component, inject } from '@angular/core';
import { BrokerStore } from '../core/broker-store';

/** Alive nodes as cards with a GPU usage meter. */
@Component({
  selector: 'app-nodes-panel',
  template: `
    @if (store.nodes().length === 0) {
      <p class="muted">No nodes alive. Submit a job to launch one.</p>
    } @else {
      <div class="grid">
        @for (n of store.nodes(); track n.id) {
          <div class="node" [class.booting]="n.status === 'booting'" [class.draining]="n.status === 'draining'">
            <div class="head">
              <span class="mono">{{ n.id }}</span>
              <span class="pill status-{{ n.status }}">{{ n.status }}</span>
            </div>
            <div class="type">
              {{ n.type }}
              @if (n.interruptible) {
                <span class="pill warn" title="35% price, can be reclaimed with 2 min notice">interruptible</span>
              }
            </div>
            <div class="meter" [attr.aria-label]="n.used_gpus + ' of ' + n.gpus + ' GPUs busy'">
              @for (g of slots(n.gpus); track $index) {
                <span [class.on]="$index < n.used_gpus"></span>
              }
            </div>
            <div class="meta muted">
              {{ n.used_gpus }}/{{ n.gpus }} GPUs · up {{ n.alive_minutes }} min
              @if (n.idle_minutes !== null) {
                · idle {{ n.idle_minutes }} min
              }
              @if (n.owner_team) {
                · {{ n.owner_team }}
              }
            </div>
          </div>
        }
      </div>
    }
  `,
  styles: `
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(12.5rem, 1fr)); gap: 0.75rem; }
    .node { border: 1px solid var(--border); border-radius: 8px; padding: 0.6rem 0.7rem; background: var(--card); }
    .node.booting { border-style: dashed; }
    .node.draining { border-color: var(--warn); }
    .head { display: flex; justify-content: space-between; align-items: center; }
    .type { font-weight: 600; margin: 0.3rem 0; display: flex; gap: 0.4rem; align-items: center; }
    .meter { display: flex; gap: 3px; margin: 0.35rem 0; }
    .meter span { flex: 1; height: 0.7rem; border-radius: 2px; background: var(--track); }
    .meter span.on { background: var(--accent); }
    .meta { font-size: 0.78rem; }
  `,
})
export class NodesPanel {
  protected readonly store = inject(BrokerStore);
  protected slots(n: number): number[] {
    return Array.from({ length: n });
  }
}
