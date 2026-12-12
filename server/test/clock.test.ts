import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { EventRepo } from '../src/db/eventRepo.js';
import { MetaRepo } from '../src/db/metaRepo.js';
import { SimClock } from '../src/sim/clock.js';

function makeClock(db = openDatabase(':memory:')) {
  return new SimClock(new EventRepo(db), new MetaRepo(db), 1_000);
}

describe('SimClock', () => {
  it('fires events in time order, ties in insertion order', () => {
    const clock = makeClock();
    const fired: string[] = [];
    clock.on('e', (ev) => fired.push(`${ev.ref}@${clock.now()}`));
    clock.schedule(5_000, 'e', 'c');
    clock.schedule(3_000, 'e', 'a');
    clock.schedule(3_000, 'e', 'b');
    clock.schedule(9_000, 'e', 'late');
    clock.advanceTo(6_000);
    expect(fired).toEqual(['a@3000', 'b@3000', 'c@5000']);
    expect(clock.now()).toBe(6_000);
  });

  it('processes events scheduled by handlers within the same advance', () => {
    const clock = makeClock();
    const fired: number[] = [];
    clock.on('tick', () => {
      fired.push(clock.now());
      if (fired.length < 3) clock.schedule(clock.now() + 1_000, 'tick', 'x');
    });
    clock.schedule(2_000, 'tick', 'x');
    clock.advanceTo(10_000);
    expect(fired).toEqual([2_000, 3_000, 4_000]);
  });

  it('runs the after-each hook once per event', () => {
    const clock = makeClock();
    let passes = 0;
    clock.on('e', () => {});
    clock.setAfterEach(() => passes++);
    clock.schedule(2_000, 'e', '1');
    clock.schedule(3_000, 'e', '2');
    clock.advanceBy(5_000);
    expect(passes).toBe(2);
  });

  it('never moves backwards and clamps past events to now', () => {
    const clock = makeClock();
    clock.on('e', () => {});
    clock.advanceTo(5_000);
    expect(() => clock.advanceTo(4_000)).toThrow();
    clock.schedule(100, 'e', 'past');
    expect(clock.nextEventAt()).toBe(5_000);
  });

  it('keeps time and pending events in the database (restart safety)', () => {
    const db = openDatabase(':memory:');
    const first = makeClock(db);
    first.on('e', () => {});
    first.schedule(50_000, 'e', 'pending');
    first.advanceTo(20_000);
    const second = makeClock(db); // same database, new process
    expect(second.now()).toBe(20_000);
    expect(second.pendingEvents().map((e) => e.ref)).toEqual(['pending']);
  });
});
