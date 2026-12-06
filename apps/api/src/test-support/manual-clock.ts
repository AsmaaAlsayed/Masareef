import type { Deadline } from '../platform.js';

/** A clock the test advances by hand, so time limits are exercised without waiting. */
export class ManualClock {
  private time = 0;
  private readonly waiting = new Set<{ at: number; fire: () => void }>();
  cancelled = 0;
  readonly started: number[] = [];

  startDeadline(milliseconds: number): Deadline {
    this.started.push(milliseconds);
    const entry = { at: this.time + milliseconds, fire: () => undefined as void };
    const expired = new Promise<void>((resolve) => {
      entry.fire = resolve;
    });
    this.waiting.add(entry);
    return {
      expired,
      cancel: () => {
        this.cancelled += 1;
        this.waiting.delete(entry);
      },
    };
  }

  advance(milliseconds: number): void {
    this.time += milliseconds;
    for (const entry of this.waiting) {
      if (entry.at <= this.time) {
        this.waiting.delete(entry);
        entry.fire();
      }
    }
  }
}
