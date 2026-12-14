/** Stand-in for next/headers in route-handler tests: the "browser" whose cookies the handler sees is set per call. */
export const state: { jar: Map<string, string> } = { jar: new Map() };

export async function cookies() {
  return {
    get: (name: string) => (state.jar.has(name) ? { name, value: state.jar.get(name)! } : undefined),
    set: (name: string, value: string) => void state.jar.set(name, value),
    delete: (name: string) => void state.jar.delete(name),
  };
}

export async function headers() {
  return new Headers();
}
