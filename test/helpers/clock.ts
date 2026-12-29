import type { Clock } from '../../src/shared/clock.js';

export interface MutableClock extends Clock {
  set(date: Date): void;
  advance(milliseconds: number): void;
}

/** Relógio controlado pelo teste (R01, gateway). Começa em `start` e só anda quando mandado. */
export function createMutableClock(start: Date = new Date()): MutableClock {
  let current = start.getTime();
  return {
    now: () => new Date(current),
    set: (date) => {
      current = date.getTime();
    },
    advance: (milliseconds) => {
      current += milliseconds;
    },
  };
}
