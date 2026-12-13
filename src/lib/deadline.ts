import { AsyncLocalStorage } from "node:async_hooks";

const deadlines = new AsyncLocalStorage<number>();

/** Runs `work` knowing the time (epoch ms) by which the whole request must be done. */
export function withDeadline<T>(deadline: number, work: () => Promise<T>): Promise<T> {
  const outer = deadlines.getStore();
  return deadlines.run(outer === undefined ? deadline : Math.min(outer, deadline), work);
}

/** The deadline of the request this runs in, if one was set. */
export const currentDeadline = (): number | null => deadlines.getStore() ?? null;
