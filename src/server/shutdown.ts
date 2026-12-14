import { singleton } from "@/server/singleton";

// Shared through globalThis: the instrumentation hook and the route handlers are separate bundles.
const state = () => singleton("shutdown", () => ({ draining: false, inFlight: 0 }));

/** True once SIGTERM/SIGINT arrived: finish what is running, take on nothing new. */
export const isDraining = (): boolean => state().draining;
export const startDraining = (): void => {
  state().draining = true;
};

/** Requests still running, so a shutdown waits for them before it closes the database pool. */
export const inFlight = (): number => state().inFlight;
export async function track<T>(work: () => Promise<T>): Promise<T> {
  state().inFlight += 1;
  try {
    return await work();
  } finally {
    state().inFlight -= 1;
  }
}
