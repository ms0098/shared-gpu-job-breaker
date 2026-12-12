import type { EventRepo, SimEvent } from '../db/eventRepo.js';
import type { MetaRepo } from '../db/metaRepo.js';

export type EventHandler = (event: SimEvent) => void;

const CLOCK_KEY = 'sim_clock_ms';

/**
 * Event-driven simulated clock. Time only moves when advanceTo() is called; events
 * fire in exact (time, insertion order) order. The queue and the current time live in
 * SQLite, so after a restart the clock resumes exactly where it stopped.
 *
 * Handlers never sleep: they mutate state and may schedule further events.
 */
export class SimClock {
  private readonly handlers = new Map<string, EventHandler>();
  private afterEach: () => void = () => {};

  constructor(
    private readonly events: EventRepo,
    private readonly meta: MetaRepo,
    initialMs: number,
  ) {
    if (this.meta.get(CLOCK_KEY) === undefined) this.meta.set(CLOCK_KEY, initialMs);
  }

  now(): number {
    return this.meta.getNumber(CLOCK_KEY, 0);
  }

  on(kind: string, handler: EventHandler): void {
    this.handlers.set(kind, handler);
  }

  /** Hook run after every event (the broker uses it to run a scheduling pass). */
  setAfterEach(fn: () => void): void {
    this.afterEach = fn;
  }

  schedule(at: number, kind: string, ref: string): void {
    if (!this.handlers.has(kind)) throw new Error(`No handler registered for event kind "${kind}"`);
    // Events can never fire in the past: clamp to now.
    this.events.insert(Math.max(at, this.now()), kind, ref);
  }

  nextEventAt(): number | undefined {
    return this.events.peek()?.at;
  }

  pendingEvents(): SimEvent[] {
    return this.events.all();
  }

  /** Fire every event with at <= target in order, then set the clock to target. */
  advanceTo(target: number): number {
    if (target < this.now()) throw new Error('The simulated clock cannot move backwards');
    let fired = 0;
    for (;;) {
      const ev = this.events.peek();
      if (!ev || ev.at > target) break;
      this.events.delete(ev.seq);
      this.meta.set(CLOCK_KEY, ev.at);
      const handler = this.handlers.get(ev.kind);
      if (!handler) throw new Error(`No handler registered for event kind "${ev.kind}"`);
      handler(ev);
      this.afterEach();
      fired++;
    }
    this.meta.set(CLOCK_KEY, target);
    return fired;
  }

  advanceBy(ms: number): number {
    return this.advanceTo(this.now() + ms);
  }

  /** Fire events until the queue is empty or `limit` is reached (end-of-replay drain). */
  runUntilIdle(limit = Number.MAX_SAFE_INTEGER): void {
    for (let next = this.nextEventAt(); next !== undefined && next <= limit; next = this.nextEventAt()) {
      this.advanceTo(next);
    }
  }
}
