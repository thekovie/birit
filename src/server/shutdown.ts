import { singleton } from "@/server/singleton";

// Shared through globalThis: the instrumentation hook and the route handlers are separate bundles.
const state = () => singleton("shutdown", () => ({ draining: false }));

/** True once SIGTERM/SIGINT arrived: finish what is running, take on nothing new. */
export const isDraining = (): boolean => state().draining;
export const startDraining = (): void => {
  state().draining = true;
};
