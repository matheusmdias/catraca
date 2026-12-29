/** Fonte de tempo injetável: regras como R01 (data no futuro) e o gateway dependem dela. */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date(),
};
